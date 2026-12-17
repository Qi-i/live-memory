import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const workflow = read(".github/workflows/deploy.yml");
assert.match(workflow, /enable_account_ticket_watch:\s+description:[^\r\n]+\s+type: boolean\s+required: false\s+default: false/);
assert.match(workflow, /VITE_TICKET_WATCH_ACCOUNT_V1: \$\{\{ inputs\.enable_account_ticket_watch == true && '1' \|\| '0' \}\}/);
assert.match(read("src/accountTicketWatch.ts"), /VITE_TICKET_WATCH_ACCOUNT_V1 === "1"/);
const dbWorkflow = read(".github/workflows/v3-db-contract.yml");
assert.ok(dbWorkflow.indexOf("027_v3_legacy_cdn_media_reference_compat.sql") >= 0);
assert.ok(dbWorkflow.indexOf("v3_ticket_watch_upgrade_checks.sql") >
  dbWorkflow.indexOf("027_v3_legacy_cdn_media_reference_compat.sql"));
assert.match(dbWorkflow, /PGHOST: 127\.0\.0\.1/);
assert.match(read("tests/db/v3_ticket_watch_upgrade_checks.sql"), /028_ticket_watch_account\.sql/);
console.log("Ticket watch release wiring: explicit opt-in, default off, and isolated migration order verified.");
