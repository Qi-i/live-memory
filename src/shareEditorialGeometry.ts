export type EditorialRect = {x:number;y:number;width:number;height:number};

// Exactly five posters have enough room for an intentional lead layout.
// This geometry is shared by the DOM preview and PNG renderer.
export function fivePosterGeometry(area:EditorialRect,gap:number,aspects:readonly number[]):EditorialRect[]{
  const {x,y,width:w,height:h}=area;
  if(w/h>=2.05&&aspects.length===5&&aspects.every(r=>r<=.88)){
    // A wide page with five upright posters reads as a gallery, not a strip
    // of panoramic crops. Give all five a common baseline and full artwork.
    const ratios=aspects.map(r=>Math.max(.45,r));
    const leadScale=1.12;
    const height=Math.min(h/leadScale,(w-4*gap)/(ratios.reduce((sum,r)=>sum+r,0)+ratios[0]*(leadScale-1)));
    const widths=ratios.map((r,i)=>r*height*(i===0?leadScale:1));
    let left=x+(w-widths.reduce((sum,n)=>sum+n,0)-4*gap)/2;
    const bottom=y+(h+height*leadScale)/2;
    return widths.map((width,i)=>{
      const panelHeight=height*(i===0?leadScale:1);
      const rect={x:left,y:bottom-panelHeight,width,height:panelHeight};
      left+=width+gap;
      return rect;
    });
  }
  if(w/h>=1.08){
    const lead=(w-gap)*.38;
    const col=(w-lead-2*gap)/2;
    const row=(h-gap)/2;
    return [{x,y,width:lead,height:h},
      ...Array.from({length:4},(_,i)=>({x:x+lead+gap+(i%2)*(col+gap),
        y:y+Math.floor(i/2)*(row+gap),width:col,height:row}))];
  }
  const lead=(w-gap)*.53;
  const col=w-lead-gap;
  const row=(h-2*gap)/3;
  return [{x,y,width:lead,height:row*2+gap},
    {x:x+lead+gap,y,width:col,height:row},
    {x:x+lead+gap,y:y+row+gap,width:col,height:row},
    {x,y:y+2*(row+gap),width:lead,height:row},
    {x:x+lead+gap,y:y+2*(row+gap),width:col,height:row}];
}

export function editorialCaptionHeight(rect:EditorialRect){
  return Math.round(Math.max(30,Math.min(54,rect.height*.15,rect.width*.17)));
}
