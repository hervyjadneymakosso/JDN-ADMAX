import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS"};
const out=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:{...cors,"Content-Type":"application/json"}});
Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(req.method!=="POST")return out({error:"Méthode non autorisée."},405);
 const auth=req.headers.get("Authorization")||"";
 if(!auth.startsWith("Bearer "))return out({error:"Connexion administrateur requise."},401);
 const url=Deno.env.get("SUPABASE_URL")!,anon=Deno.env.get("SUPABASE_ANON_KEY")!,service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
 const caller=createClient(url,anon,{global:{headers:{Authorization:auth}}});
 const {data:{user},error:authError}=await caller.auth.getUser();
 if(authError||!user)return out({error:"Session invalide."},401);
 const admin=createClient(url,service);
 const {data:profile}=await admin.from("profiles").select("role").eq("id",user.id).maybeSingle();
 if(profile?.role!=="admin")return out({error:"Accès réservé à l'administration."},403);
 let target="";
 try{target=String((await req.json()).user_id||"");}catch{return out({error:"Données invalides."},400);}
 if(!/^[0-9a-f-]{36}$/i.test(target)||target===user.id)return out({error:"Compte cible invalide."},400);
 const {data:targetProfile}=await admin.from("profiles").select("role").eq("id",target).maybeSingle();
 if(!targetProfile)return out({error:"Utilisateur introuvable."},404);
 if(targetProfile.role==="admin")return out({error:"La suppression d'un administrateur depuis cette interface est interdite."},403);
 const {error}=await admin.auth.admin.deleteUser(target);
 if(error)return out({error:"La suppression définitive a échoué. Vérifie les dépendances de la base."},500);
 return out({success:true});
});