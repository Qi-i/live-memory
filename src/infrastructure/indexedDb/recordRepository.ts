import type { EventRecord } from "../../domain";
import { currentStorageScope, currentStorageEpoch, normalizeRecord, storageScopeKey } from "../../storage";
import { LocalRevisionChanged, type RecordRepository, type AppliedRemoteBatch } from "../../core/ports/RecordRepository";
import { recordContentEqual, stableSerialize } from "../../core/sync/revision";
import { inspectLegacyV3Adoption } from "../../core/application/inspectLegacyV3Adoption";
import { applyRemoteAgainstLive } from "../../core/sync/applyRemote";

const LEGACY_DB_VERSION = 1;
const RECORD_STORE = "records";
const DB_BASE_NAME = "echo-archive-v2";

/**
 * Compatibility adapter over the existing per-account IndexedDB schema.
 * No database migration, deletion or change to existing record format.
 *
 * All pending writes run in ONE readwrite transaction, with the snapshot check
 * performed from the actual transaction's getAll result. New user edits cannot
 * be overwritten by a network result based on an earlier snapshot.
 */
export class IndexedDbRecordRepository implements RecordRepository {
  private readonly epoch=currentStorageEpoch();
  constructor(readonly scope: string) {
    if (!scope.trim()) throw new Error("A scoped record repository cannot use the anonymous database");
  }

  /** Explicit detail/review: no unrelated record or poster leaves IndexedDB. */
  async byId(id:string):Promise<EventRecord|undefined>{
    return this.withCurrent(id,"readonly",row=>row);
  }

  async list(): Promise<EventRecord[]> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(RECORD_STORE, "readonly");
      const req = tx.objectStore(RECORD_STORE).getAll();
      let value: EventRecord[] = [];
      req.onsuccess = () => {
        if(!this.inScope()){tx.abort();return;}
        value = (req.result as EventRecord[]).map(normalizeRecord).sort((a, b) => b.date.localeCompare(a.date));
      };
      tx.oncomplete = () => { db.close(); try{this.checkScope();resolve(value);}catch(error){reject(error);} };
      tx.onabort = () => { db.close(); reject(tx.error ?? new Error("Record read aborted")); };
      tx.onerror = () => { db.close(); reject(tx.error ?? new Error("Record read failed")); };
    });
  }

  // The live re-read before a network CAS and the transaction after its reply
  // are deliberately separate. No database transaction crosses the network.
  // Never emulate this with a memoized snapshot: a second tab can edit during either await.
  private async withCurrent<T>(id:string,mode:IDBTransactionMode,
    inspect:(row:EventRecord|undefined,store:IDBObjectStore)=>T):Promise<T>{
    if(!id.trim())throw Error("V3_INVALID_RECORD_ID");
    const db=await this.open();
    return new Promise<T>((resolve,reject)=>{
      let value:T,cause:unknown;
      let tx:IDBTransaction;
      try{this.checkScope();tx=db.transaction(RECORD_STORE,mode);}catch(error){db.close();reject(error);return;}
      const store=tx.objectStore(RECORD_STORE),req=store.get(id);
      req.onsuccess=()=>{
        try{this.checkScope();const row=req.result?normalizeRecord(req.result):undefined;
          if(row&&row.id!==id)throw Error("V3_RECORD_KEY_MISMATCH");
          value=inspect(row,store);}
        catch(error){cause=error;tx.abort();}
      };
      tx.oncomplete=()=>{db.close();try{this.checkScope();resolve(value);}catch(error){reject(error);}};
      tx.onabort=()=>{db.close();reject(cause??tx.error??Error("Scoped record operation aborted"));};
    });
  }

  readCurrentForUpload(id:string):Promise<EventRecord|undefined>{
    return this.byId(id);
  }

  /** No-baseline original proof is bound to the exact stored representation:
   * canonical media revisions omit transport URLs and therefore cannot detect
   * every possible legacy inline-byte replacement with an old Storage path. */
  async saveExactIfUnchanged(record:EventRecord,expected:EventRecord):Promise<void>{
    if(record.id!==expected.id)throw Error("V3_RECORD_KEY_MISMATCH");
    await this.withCurrent(record.id,"readwrite",(current,store)=>{
      if(!current||stableSerialize(current)!==stableSerialize(expected))throw new LocalRevisionChanged(record.id);
      store.put(normalizeRecord(record));
    });
  }

  applyUploadReceipt(expected:EventRecord,receipt:EventRecord,includeMedia:boolean):Promise<boolean>{
    if(expected.id!==receipt.id)return Promise.reject(Error("V3_SYNC_RECEIPT_IDENTITY_MISMATCH"));
    return this.withCurrent(expected.id,"readwrite",(row,store)=>{
      const result=applyRemoteAgainstLive([expected],[receipt],row?[row]:[],{includeMedia});
      if(!result.acceptedIds.length)return false;
      const merged=result.records[0];
      if(JSON.stringify(row)!==JSON.stringify(merged))store.put(normalizeRecord(merged));
      return true;
    });
  }

  async upsert(record: EventRecord): Promise<void> {
    const db = await this.open();
    this.checkScope();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(RECORD_STORE, "readwrite");
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onabort = () => { db.close(); reject(tx.error ?? new Error("Record write aborted")); };
      tx.onerror = () => { db.close(); reject(tx.error ?? new Error("Record write failed")); };
      // The transaction has been opened after the scope assertion. Even if
      // navigation changes scopes meanwhile, its store is tied to the old DB.
      tx.objectStore(RECORD_STORE).put(normalizeRecord(record));
    });
  }


  /**
   * Atomic, exact local transport adoption. This is NOT a general replacement
   * API: it rejects any changed, extra, absent or concurrently edited V2 row.
   * The cloud snapshot must have already passed authenticated provenance and
   * be fully cached for private image recovery before this method is called.
   */
  async adoptVerifiedCloudTransport(expected:EventRecord[],cloud:EventRecord[]){
    this.checkScope();
    const inspection=inspectLegacyV3Adoption(expected,cloud);
    if(!inspection.changed)return inspection;
    const db=await this.open();
    this.checkScope();
    return new Promise<typeof inspection>((resolve,reject)=>{
      const tx=db.transaction(RECORD_STORE,"readwrite");
      const store=tx.objectStore(RECORD_STORE);
      const req=store.getAll();
      let cause:Error|null=null;
      req.onsuccess=()=>{
        try{
          this.checkScope();
          const live=(req.result as EventRecord[]).map(normalizeRecord);
          if(live.length!==expected.length)throw Error("V3_ADOPTION_LOCAL_CHANGED");
          const before=new Map(expected.map(row=>[row.id,stableSerialize(row)]));
          if(before.size!==expected.length||live.some(row=>
            before.get(row.id)!==stableSerialize(row))){
            throw Error("V3_ADOPTION_LOCAL_CHANGED");
          }
          inspectLegacyV3Adoption(live,cloud);
          for(const row of cloud)store.put(normalizeRecord(row));
        }catch(err){
          cause=err instanceof Error?err:Error("V3_ADOPTION_CHECK_FAILED");
          tx.abort();
        }
      };
      tx.oncomplete=()=>{db.close();resolve(inspection);};
      tx.onabort=()=>{db.close();reject(cause??tx.error??Error("V3_ADOPTION_ATOMIC_ABORT"));};
      tx.onerror=()=>{db.close();reject(cause??tx.error??Error("V3_ADOPTION_ATOMIC_ERROR"));};
    });
  }

  async saveIfUnchanged(record: EventRecord, expectedSnapshot: EventRecord | null): Promise<void> {
    if (expectedSnapshot && expectedSnapshot.id !== record.id) {
      throw new Error("Editor baseline ID does not match the record being saved");
    }
    const db = await this.open();
    this.checkScope();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(RECORD_STORE, "readwrite");
      const store = tx.objectStore(RECORD_STORE);
      const currentRequest = store.get(record.id);
      let preconditionError: Error | null = null;
      currentRequest.onsuccess = () => {
        if (!this.inScope()) {
          preconditionError = new Error("Account changed before record save committed");
          tx.abort();
          return;
        }
        const existing = currentRequest.result as EventRecord | undefined;
        const matches = expectedSnapshot === null
          ? existing === undefined
          : Boolean(existing && recordContentEqual(normalizeRecord(existing), expectedSnapshot));
        if (!matches) {
          preconditionError = new LocalRevisionChanged(record.id);
          tx.abort();
          return;
        }
        store.put(normalizeRecord(record));
      };
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onabort = () => {
        db.close();
        reject(preconditionError ?? tx.error ?? new Error("Record save transaction aborted"));
      };
      tx.onerror = () => {
        db.close();
        reject(preconditionError ?? tx.error ?? new Error("Record save transaction failed"));
      };
    });
  }


  /**
   * Portable restore is additive and transactional: old V2/V3 rows are never
   * rewritten, even if another tab edits between the import preview and commit.
   * A collision with DIFFERENT content aborts the complete transaction. No
   * destructive clear/put of the existing archive is allowed.
   */
  async insertMissingAtomic(records: readonly EventRecord[]): Promise<{
    insertedIds: string[]; alreadyPresentIds: string[];
  }> {
    this.checkScope();
    const normalized = records.map(normalizeRecord);
    const ids = new Set(normalized.map(row => row.id));
    if (ids.size !== normalized.length ||
        normalized.some(row => !row.id.trim())) {
      throw new Error("V3_RESTORE_INVALID_RECORD_IDS");
    }
    const db = await this.open();
    this.checkScope();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(RECORD_STORE, "readwrite");
      const store = tx.objectStore(RECORD_STORE);
      const req = store.getAll();
      let cause: Error | null = null;
      const insertedIds: string[] = [];
      const alreadyPresentIds: string[] = [];
      req.onsuccess = () => {
        try {
          this.checkScope();
          const existing = new Map((req.result as EventRecord[]).map(row => [row.id, normalizeRecord(row)]));
          // Check ALL collisions before adding ANY row. A later transaction
          // abort also rolls back every newly inserted row atomically.
          for (const row of normalized) {
            const current = existing.get(row.id);
            if (!current) continue;
            if (JSON.stringify(current) !== JSON.stringify(row)) {
              throw new Error("V3_RESTORE_EXISTING_RECORD_CONFLICT");
            }
            alreadyPresentIds.push(row.id);
          }
          for (const row of normalized) {
            if (existing.has(row.id)) continue;
            store.add(row);
            insertedIds.push(row.id);
          }
        } catch (error) {
          cause = error instanceof Error ? error : new Error("V3_RESTORE_PRECONDITION_FAILED");
          tx.abort();
        }
      };
      tx.oncomplete = () => {
        db.close();
        resolve({ insertedIds, alreadyPresentIds });
      };
      tx.onabort = () => {
        db.close();
        reject(cause ?? tx.error ?? new Error("V3_RESTORE_ATOMIC_TRANSACTION_ABORTED"));
      };
      tx.onerror = () => {
        db.close();
        reject(cause ?? tx.error ?? new Error("V3_RESTORE_ATOMIC_TRANSACTION_FAILED"));
      };
    });
  }

  async applyRemoteIfUnchanged(
    requestSnapshot: EventRecord[],
    remoteResult: EventRecord[],
    options: { includeMedia?: boolean } = {},
  ): Promise<AppliedRemoteBatch> {
    const db = await this.open();
    this.checkScope();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(RECORD_STORE, "readwrite");
      const store = tx.objectStore(RECORD_STORE);
      const req = store.getAll();
      let planned: AppliedRemoteBatch | undefined;

      req.onsuccess = () => {
        // All get/compare/put work occurs in this same live IndexedDB
        // transaction. Do not await a network promise inside this callback.
        if (!this.inScope()) {
          tx.abort();
          return;
        }
        const rows = (req.result as EventRecord[]).map(normalizeRecord);
        const result = applyRemoteAgainstLive(requestSnapshot, remoteResult, rows, options);
        const accepted = new Set(result.acceptedIds);
        const existing = new Map(rows.map((record) => [record.id, record]));
        for (const candidate of result.records) {
          if (!accepted.has(candidate.id)) continue;
          if (JSON.stringify(existing.get(candidate.id)) !== JSON.stringify(candidate)) {
            store.put(normalizeRecord(candidate));
          }
        }
        planned = result;
      };

      tx.oncomplete = () => {
        db.close();
        if (!planned) {
          reject(new Error("Remote batch finished without a validated write plan"));
          return;
        }
        try{this.checkScope();resolve(planned);}catch(error){reject(error);}
      };
      tx.onabort = () => { db.close(); reject(tx.error ?? new Error("Remote batch transaction aborted")); };
      tx.onerror = () => { db.close(); reject(tx.error ?? new Error("Remote batch transaction failed")); };
    });
  }

  private checkScope(): void {
    if (!this.inScope()) {
      throw new Error("Account scope changed while preparing a database operation");
    }
  }
  private inScope(){return currentStorageScope()===this.scope&&currentStorageEpoch()===this.epoch;}

  private async open(): Promise<IDBDatabase> {
    this.checkScope();
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(storageScopeKey(DB_BASE_NAME, this.scope), LEGACY_DB_VERSION);
      request.onerror = () => reject(request.error ?? new Error("Scoped IndexedDB unavailable"));
      request.onupgradeneeded = () => {
        // New users receive the same original database format; existing user
        // databases are opened without structural migration.
        const db = request.result;
        if (!db.objectStoreNames.contains(RECORD_STORE)) {
          const store = db.createObjectStore(RECORD_STORE, { keyPath: "id" });
          for (const name of ["date", "city", "category", "status"]) {
            store.createIndex(name, name);
          }
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        if (!this.inScope()) {
          db.close();
          reject(new Error("Account switched while opening scoped IndexedDB"));
          return;
        }
        db.onversionchange = () => db.close();
        resolve(db);
      };
    });
  }
}
