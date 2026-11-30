import React,{useState} from "react";
import ReactDOM from "react-dom/client";
import {ShareStudio,type ShareFormat} from "../../src/shareStudio";
import type {EventRecord} from "../../src/domain";
import "../../src/base.css";
import "../../src/brand.css";
const stamp="2026-01-01T00:00:00Z";
const dimensions=[[240,600],[400,600],[900,400],[500,500],[400,780],[600,430],[350,720]];
const records:EventRecord[]=dimensions.map(([width,height],i)=>{
  const id="synthetic-"+i;
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="hsl(${i*45},55%,52%)"/><rect x="2" y="2" width="${width-4}" height="${height-4}" fill="none" stroke="white" stroke-width="4"/></svg>`;
  return {schemaVersion:2,id,title:"测试海报 "+i,category:"concert",status:"watched",recordState:"normal",date:"2026-01-0"+(i+1),city:"测试城市",venue:"测试场馆",artists:["艺人"+i],lineup:[],companions:[],tags:[],setlist:[],sourceChannel:"other",favorite:false,colors:["#214b55","#cfba81"],createdAt:stamp,updatedAt:stamp,media:[{id:"poster-"+i,recordId:id,kind:"poster",src:"data:image/svg+xml,"+encodeURIComponent(svg),createdAt:stamp,updatedAt:stamp}]};
});
function Harness(){
  const [format,setFormat]=useState<ShareFormat>("adaptive-landscape");
  return <ShareStudio records={records} format={format} setFormat={setFormat} mapSettings={{provider:"none",amapKey:"",amapSecurityCode:"",baiduAk:""}} onOpenMapSettings={()=>{}} onClose={()=>{}}/>;
}
ReactDOM.createRoot(document.getElementById("root")!).render(<Harness/>);
