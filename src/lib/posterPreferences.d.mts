import type {TilingItem} from "./ratioTiling.mjs";
export function reconcileOrder(ids:readonly string[],preferred:readonly string[]):string[];
export function swapOrder(ids:readonly string[],from:string,to:string):string[];
export function applyPosterPreferences(items:readonly TilingItem[],order:readonly string[],weights:Readonly<Record<string,number>>):TilingItem[];
