import { createHmac } from "node:crypto";
const MAX={name:120,contact:180,details:3000};
const DB=(process.env.SUPABASE_URL||"").replace(/\/$/,"");
const KEY=process.env.SUPABASE_SERVICE_ROLE_KEY||"";
const HMAC=process.env.RATE_LIMIT_HMAC_SECRET||"";
function clean(v,n){if(typeof v!=="string")return null;const s=v.replace(/[\u0000-\u001F\u007F]/g," ").replace(/\s+/g," ").trim();return s&&s.length<=n?s:null;}
export default async function handler(req,res){
 if(req.method!=="POST"){res.setHeader("Allow","POST");return res.status(405).json({error:"method_not_allowed"});}
 if(!req.headers["content-type"]?.toLowerCase().includes("application/json"))return res.status(415).json({error:"content_type_must_be_json"});
 let raw;try{raw=JSON.stringify(req.body??{});}catch{return res.status(400).json({error:"invalid_json"});}
 if(raw.length>6000||!req.body||typeof req.body!=="object"||Array.isArray(req.body))return res.status(413).json({error:"request_too_large_or_invalid"});
 const name=clean(req.body.name,MAX.name),contact=clean(req.body.contact,MAX.contact),details=clean(req.body.details,MAX.details);
 if(!name||!contact||!details||req.body.consent!==true)return res.status(400).json({error:"invalid_input_or_consent_required"});
 if(!DB.startsWith("https://")||!KEY||HMAC.length<32)return res.status(503).json({error:"lead_service_not_configured"});
 const idem=req.headers["idempotency-key"];
 if(idem&&(typeof idem!=="string"||!/^[A-Za-z0-9._:-]{8,128}$/.test(idem)))return res.status(400).json({error:"invalid_idempotency_key"});
 // Configure x-real-ip to be overwritten by the trusted hosting proxy.
 const ip=String(req.headers["x-real-ip"]||req.socket?.remoteAddress||"unknown");
 const fingerprint=createHmac("sha256",HMAC).update(ip).digest("hex");
 try{
  const db=await fetch(`${DB}/rest/v1/rpc/submit_redfrog_lead`,{method:"POST",
   headers:{apikey:KEY,Authorization:`Bearer ${KEY}`,"Content-Type":"application/json"},
   body:JSON.stringify({p_name:name,p_contact:contact,p_details:details,p_consent:true,
    p_idempotency_key:idem||null,p_client_fingerprint:fingerprint}),signal:AbortSignal.timeout(8000)});
  if(!db.ok)return res.status(503).json({error:"lead_persistence_unavailable"});
  const result=await db.json();
  if(result?.rate_limited)return res.status(429).json({error:"rate_limited"});
  if(!result?.lead_id)return res.status(503).json({error:"lead_persistence_invalid_response"});
  return res.status(202).json({success:true,reference:result.lead_id,notification:"queued"});
 }catch{return res.status(503).json({error:"lead_service_unavailable"});}
}
