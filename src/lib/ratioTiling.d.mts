export type TilingItem={id:string;ratio:number;weight?:number};
export type TilingRect={id:string;x:number;y:number;width:number;height:number};
export type TilingOptions={width:number;targetAspect?:number;maxHeight?:number;gap?:number;balance?:number;seed?:number;iterations?:number};
export type TilingResult={width:number;height:number;gap:number;rects:TilingRect[];score:number;fill:number};
export function solveTiling(items:readonly TilingItem[],options:TilingOptions):TilingResult;
