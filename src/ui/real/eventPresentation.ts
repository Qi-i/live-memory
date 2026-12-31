const calendarClock = new Intl.DateTimeFormat("en-CA", {timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
export function eventRelativeTime(record:{date:string;time?:string;status:string;recordState?:string},now=new Date()):string{
  if((record.recordState??"normal")!=="normal"||!["planned","watched"].includes(record.status)||!/^\d{4}-\d{2}-\d{2}$/.test(record.date)||!Number.isFinite(now.getTime()))return "";
  const target=Date.parse(record.date+"T00:00:00Z");
  if(!Number.isFinite(target)||new Date(target).toISOString().slice(0,10)!==record.date)return "";
  const part=Object.fromEntries(calendarClock.formatToParts(now).map(item=>[item.type,item.value]));
  const today=Date.parse(`${part.year}-${part.month}-${part.day}T00:00:00Z`);
  const days=(target-today)/86400000;
  if(days>0)return record.status==="watched"?"":`还有 ${days} 天`;
  if(days<0)return `${-days} 天前`;
  const time=/^([01]\d|2[0-3]):([0-5]\d)$/.exec(record.time||"");
  if(!time)return "今天";
  const delta=Number(time[1])*60+Number(time[2])-Number(part.hour)*60-Number(part.minute);
  if(delta>0&&record.status==="watched")return "";
  if(delta>0)return delta<60?"1 小时内":`还有 ${Math.ceil(delta/60)} 小时`;
  if(delta===0)return record.status==="planned"?"现在开演":"刚刚";
  return -delta<60?"刚刚":`${Math.floor(-delta/60)} 小时前`;
}
