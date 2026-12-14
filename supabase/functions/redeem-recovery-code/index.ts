import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS"};
const out=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:{...cors,"Content-Type":"application/json"}});
async function digest(code:string){const d=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(code));return [...new Uint8Array(d)].map(x=>x.toString(16).padStart(2,"0")).join("");}
Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(req.method!=="POST")return out({error:"Méthode non autorisée."},405);
 let code="",next="";
 try{const b=await req.json();code=String(b.code||"").trim().toUpperCase().replace(/\s+/g,"");next=String(b.password||"");}catch{return out({error:"Données invalides."},400);}
 if(!/^[A-HJ-NP-Z2-9]{12}$/.test(code))return out({error:"Code incorrect ou expiré."},400);
 if(next.length<10||next.length>72)return out({error:"Choisis un mot de passe de 10 à 72 caractères."},400);
 const client=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
 const {data:userId,error}=await client.rpc("consume_account_recovery_code",{p_code_hash:await digest(code)});
 if(error||!userId)return out({error:"Code incorrect, déjà utilisé, révoqué ou expiré. Contacte l'assistance pour un nouveau code."},400);
 const {error:updateError}=await client.auth.admin.updateUserById(userId,{password:next,email_confirm:true});
 if(updateError)return out({error:"Le changement n'a pas abouti. Contacte l'assistance pour obtenir un nouveau code."},500);
 return out({success:true,message:"Mot de passe modifié. Tu peux maintenant te connecter avec ton nouveau mot de passe."});
});