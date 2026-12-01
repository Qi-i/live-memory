export function partitionVirtualRows<T extends {id:string}>(rows:readonly T[],blockSize?:number):{start:number;items:T[];key:string}[];
