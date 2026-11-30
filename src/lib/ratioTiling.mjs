// Ratio-driven ordered slicing layout, independently implemented for Qi apps.
// Reference concept: PhoLo (https://kannmu.top/tools/pholo/). No upstream code copied.
export function solveTiling(items, options) {
  const {width,targetAspect=1.4,maxHeight=Infinity,gap=0,balance=.8,seed=1,iterations=180}=options;
  if(!Number.isFinite(width)||width<=0||!Number.isFinite(targetAspect)||targetAspect<=0||!(maxHeight>0))throw Error("Invalid layout bounds");
  if(!items.length)return {width,height:0,gap:0,rects:[],score:0,fill:0};
  if(new Set(items.map(x=>x.id)).size!==items.length||items.some(x=>!Number.isFinite(x.ratio)||x.ratio<=0||!Number.isFinite(x.weight??1)||(x.weight??1)<=0))throw Error("Invalid image identity, ratio or weight");
  const n=items.length;
  let state=seed>>>0;
  const random=()=>{state=(Math.imul(state,1664525)+1013904223)>>>0;return state/4294967296};
  const leaves=items.map((x,i)=>({i,a:x.ratio,b:0,n:1}));
  const join=(axis,l,r)=>axis===0?{axis,l,r,a:l.a+r.a,b:l.b+r.b+1,n:l.n+r.n}:{axis,l,r,a:1/(1/l.a+1/r.a),b:(l.b/l.a+r.b/r.a-1)/(1/l.a+1/r.a),n:l.n+r.n};
  const build=(start,end,style,depth=0)=>{
    if(end-start===1)return leaves[start];
    const count=end-start;
    const cut=start+Math.max(1,Math.min(count-1,Math.round(count*(style===0?.5:.25+random()*.5))));
    const axis=style===0?depth%2:random()<.5?0:1;
    return join(axis,build(start,cut,style,depth+1),build(cut,end,style,depth+1));
  };
  const chain=(nodes,axis)=>{if(nodes.length===1)return nodes[0];const mid=Math.floor(nodes.length/2);return join(axis,chain(nodes.slice(0,mid),axis),chain(nodes.slice(mid),axis))};
  const rowTree=(rows,axis)=>{
    const groups=[];
    for(let start=0,r=0;r<rows;r++){const end=Math.round(n*(r+1)/rows);groups.push(chain(leaves.slice(start,end),axis));start=end}
    return chain(groups,1-axis);
  };
  const mutate=(tree)=>{
    if(tree.n===1)return tree;
    if(random()<.34)return join(1-tree.axis,tree.l,tree.r);
    if(random()<.3){
      if(tree.l.n>1)return join(tree.l.axis,tree.l.l,join(tree.axis,tree.l.r,tree.r));
      if(tree.r.n>1)return join(tree.r.axis,join(tree.axis,tree.l,tree.r.l),tree.r.r);
    }
    if(tree.l.n>1&&(tree.r.n===1||random()<.5))return join(tree.axis,mutate(tree.l),tree.r);
    if(tree.r.n>1)return join(tree.axis,tree.l,mutate(tree.r));
    return join(1-tree.axis,tree.l,tree.r);
  };
  const weights=items.reduce((sum,x)=>sum+(x.weight??1),0);
  // Clamp a requested gap only when it would dominate the entire frame.
  const effectiveGap=Math.min(Math.max(0,Number.isFinite(gap)?gap:0),width/(Math.max(2,n)*1.25),maxHeight/(Math.max(2,n)*1.25));
  const evaluate=(tree,g)=>{
    const naturalHeight=(width-tree.b*g)/tree.a;
    const h=Math.min(naturalHeight,maxHeight),w=tree.a*h+tree.b*g;
    if(!(h>0&&w>0&&Number.isFinite(h)&&Number.isFinite(w)))return null;
    const rects=[];let valid=true;
    const visit=(node,x,y,pw,ph)=>{
      if(!(pw>0&&ph>0&&Number.isFinite(pw)&&Number.isFinite(ph))){valid=false;return}
      if(node.n===1){rects.push({id:items[node.i].id,x,y,width:pw,height:ph});return}
      if(node.axis===0){const lw=node.l.a*ph+node.l.b*g;visit(node.l,x,y,lw,ph);visit(node.r,x+lw+g,y,pw-lw-g,ph)}
      else{const lh=(pw-node.l.b*g)/node.l.a;visit(node.l,x,y,pw,lh);visit(node.r,x,y+lh+g,pw,ph-lh-g)}
    };
    visit(tree,(width-w)/2,Number.isFinite(maxHeight)?(maxHeight-h)/2:0,w,h);
    if(!valid||rects.length!==n)return null;
    const area=rects.reduce((s,r)=>s+r.width*r.height,0);
    let variance=0,small=0;
    for(let i=0;i<n;i++){
      const r=rects[i];if(Math.abs(Math.log((r.width/r.height)/items[i].ratio))>1e-7)return null;
      const d=Math.log((r.width*r.height/area)/((items[i].weight??1)/weights));variance+=d*d;
      small+=Math.max(0,Math.log(Math.sqrt(area/n)*.3/Math.min(r.width,r.height)))**2;
    }
    const frameArea=width*(Number.isFinite(maxHeight)?maxHeight:h);
    const outerFill=w*h/frameArea;
    const shapeError=Math.abs(Math.log(w/h/targetAspect));
    const score=shapeError*(Number.isFinite(maxHeight)?4:2.8)+Math.sqrt(variance/n)*(.35+Math.max(0,Math.min(1,balance))*2)+(1-outerFill)*4+small/n;
    return {width,height:Number.isFinite(maxHeight)?maxHeight:h,gap:g,rects,score,fill:area/frameArea};
  };
  let best=null,bestTree=null;
  for(const g of [...new Set([effectiveGap,effectiveGap/2,0])]){
    let current=null,currentTree=null;
    const consider=(tree,step=0)=>{
      const result=evaluate(tree,g);if(!result)return;
      if(!current||result.score<current.score||random()<Math.exp((current.score-result.score)/Math.max(.01,.18*(1-step/Math.max(1,iterations))))){current=result;currentTree=tree}
      if(!best||result.score<best.score){best=result;bestTree=tree}
    };
    consider(build(0,n,0));
    const maxRows=Math.min(n,Math.max(6,Math.ceil(Math.sqrt(n)*2)),32);
    for(let rows=1;rows<=maxRows;rows++){consider(rowTree(rows,0));consider(rowTree(rows,1))}
    const budget=Math.min(400,Math.max(0,Math.floor(iterations)),Math.max(24,Math.floor(32000/n)));
    for(let i=0;i<budget;i++){consider(!currentTree||i%11===0?build(0,n,1):mutate(currentTree),i)}
    if(best)break; // Respect the requested gap whenever feasible.
  }
  if(!best||!bestTree)throw Error("No feasible slicing layout");
  return best;
}
