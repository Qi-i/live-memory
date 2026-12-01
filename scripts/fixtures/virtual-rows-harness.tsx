import {createRoot} from 'react-dom/client';
import {useState} from 'react';
import VirtualRows from '../../src/ui/VirtualRows';
const rows=Array.from({length:1000},(_,i)=>({id:'row-'+i,index:i}));
function Harness(){
 const [count,setCount]=useState(1000);
 return <><button onClick={()=>setCount(10)} id="filter">filter</button>
 <div id="viewport" style={{height:480,overflowY:'auto',border:'1px solid',width:640}}>
 <VirtualRows rows={rows.slice(0,count)} estimate={42} blockSize={12} threshold={36}
 render={(row)=><button data-row-id={row.id} key={row.id} style={{display:'block',height:row.index%2===0?36:48,width:'100%'}}>{row.id}</button>}/>
 </div></>
}
createRoot(document.getElementById('root')!).render(<Harness/>);
