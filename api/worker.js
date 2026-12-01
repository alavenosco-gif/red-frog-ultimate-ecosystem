// Protected scheduled worker for Red Frog lead notification outbox.
export default async function handler(req,res){
 if(req.method!=="POST")return res.status(405).json({error:"method_not_allowed"});
 const secret=process.env.CRON_SECRET||"";
 const supplied=String(req.headers.authorization||"").replace(/^Bearer\s+/i,"");
 if(!secret||supplied!==secret)return res.status(401).json({error:"unauthorized"});
 const db=(process.env.SUPABASE_URL||"").replace(/\/$/,"");
 const key=process.env.SUPABASE_SERVICE_ROLE_KEY||"";
 const token=process.env.TELEGRAM_BOT_TOKEN||"";
 const chat=process.env.TELEGRAM_CHAT_ID||"";
 if(!db.startsWith("https://")||!key||!token||!chat)return res.status(503).json({error:"worker_not_configured"});
 const headers={apikey:key,Authorization:`Bearer ${key}`,"Content-Type":"application/json"};
 try{
  const claim=await fetch(`${db}/rest/v1/rpc/claim_redfrog_outbox`,{method:"POST",headers,
   body:JSON.stringify({p_limit:20}),signal:AbortSignal.timeout(8000)});
  if(!claim.ok)return res.status(503).json({error:"outbox_unavailable"});
  const jobs=await claim.json();let sent=0,failed=0;
  for(const job of jobs){
   try{
    const tg=await fetch(`https://api.telegram.org/bot${token}/sendMessage`,{method:"POST",
     headers:{"Content-Type":"application/json"},body:JSON.stringify({chat_id:chat,text:`New Red Frog lead received. Reference: ${job.lead_id}`}),
     signal:AbortSignal.timeout(8000)});
    const data=await tg.json().catch(()=>null);
    if(!tg.ok||data?.ok!==true)throw new Error("telegram_delivery_failed");
    const update=await fetch(`${db}/rest/v1/redfrog_lead_outbox?id=eq.${job.id}`,{method:"PATCH",
     headers:{...headers,Prefer:"return=minimal"},body:JSON.stringify({status:"sent",sent_at:new Date().toISOString()})});
    if(!update.ok)throw new Error("outbox_update_failed");
    sent++;
   }catch{
    await fetch(`${db}/rest/v1/redfrog_lead_outbox?id=eq.${job.id}`,{method:"PATCH",
     headers:{...headers,Prefer:"return=minimal"},body:JSON.stringify({status:"pending"})}).catch(()=>{});
    failed++;
   }
  }
  return res.status(200).json({claimed:jobs.length,sent,failed});
 }catch{return res.status(503).json({error:"worker_failed"});}
}
