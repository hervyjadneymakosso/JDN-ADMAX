/* JDN ADMAX — application frontend.
   Toutes les opérations sensibles passent par les fonctions SQL sécurisées.
   Configurer config.js avant utilisation. */
const $=s=>document.querySelector(s);
const state={client:null,user:null,profile:null,notificationChannel:null,view:"overview",authMode:"register",campaigns:[],missions:[],proofs:[],payments:[],withdrawals:[]};
const roleNames={advertiser:"Annonceur",publisher:"Diffuseur",admin:"Administration"};
const navByRole={
 advertiser:[["overview","Vue d'ensemble"],["campaigns","Mes campagnes"],["newcampaign","Créer une campagne"],["payments","Paiements"],["reports","Statistiques"],["notifications","Notifications"]],
 publisher:[["overview","Vue d'ensemble"],["missions","Mes missions"],["proofs","Mes preuves"],["wallet","Portefeuille"],["withdrawals","Retraits"],["notifications","Notifications"]],
 admin:[["overview","Vue générale"],["campaigns","Campagnes"],["payments","Paiements annonceurs"],["proofs","Validation des preuves"],["missions","Gestion des missions"],["withdrawals","Retraits"],["users","Utilisateurs"],["ledger","Journal financier"],["notifications","Notifications"]]
};
function toast(msg){const t=$("#toast");t.textContent=msg;t.classList.add("show");setTimeout(()=>t.classList.remove("show"),3300)}

function pushSettingsPanel(){return panel("Notifications sur le téléphone",'<p>Active les alertes JDN ADMAX pour recevoir les nouvelles missions même lorsque le site est fermé.</p><p class="hint" id="pushStatus">Vérification du navigateur…</p><div class="actions"><button class="btn primary btn-small" type="button" id="enablePushBtn">Activer les notifications</button><button class="btn ghost btn-small" type="button" id="disablePushBtn">Désactiver sur cet appareil</button></div>')}
function urlBase64ToUint8Array(value){const padding="=".repeat((4-value.length%4)%4);const base64=(value+padding).replace(/-/g,"+").replace(/_/g,"/");const raw=atob(base64);return Uint8Array.from([...raw].map(c=>c.charCodeAt(0)))}
async function bindPushSettings(root){
 const status=root.querySelector("#pushStatus"),enable=root.querySelector("#enablePushBtn"),disable=root.querySelector("#disablePushBtn");
 if(!status||!enable||!disable||!state.user||!state.client)return;
 const supported="serviceWorker" in navigator&&"PushManager" in window&&"Notification" in window;
 if(!supported){status.textContent="Ce navigateur ne prend pas en charge les notifications push. Ouvre JDN ADMAX dans Chrome.";enable.disabled=true;disable.disabled=true;return}
 const saveSubscription=async sub=>{
  const json=sub.toJSON();
  if(!json.endpoint||!json.keys?.p256dh||!json.keys?.auth)throw new Error("L'abonnement push du téléphone est incomplet.");
  const {error}=await state.client.from("push_subscriptions").upsert({user_id:state.user.id,endpoint:json.endpoint,p256dh:json.keys.p256dh,auth:json.keys.auth,updated_at:new Date().toISOString()},{onConflict:"endpoint"});
  if(error)throw error;
 };
 try{
  const reg=await navigator.serviceWorker.register("/sw.js");
  const current=await reg.pushManager.getSubscription();
  if(current&&Notification.permission==="granted"){
   await saveSubscription(current);
   status.textContent="Push activé et appareil enregistré pour recevoir les alertes.";
  }else if(Notification.permission==="denied"){
   status.textContent="Notifications bloquées par Android ou le navigateur. Autorise-les dans les paramètres de Chrome.";
  }else{
   status.textContent="Active les notifications pour recevoir les alertes JDN ADMAX.";
  }
  enable.disabled=!!current&&Notification.permission==="granted";disable.disabled=!current;
 }catch(e){status.textContent="Enregistrement push impossible : "+(e.message||e);enable.disabled=false}
 enable.onclick=async()=>{
  enable.disabled=true;
  try{
   if(!window.JDN_CONFIG?.VAPID_PUBLIC_KEY)throw new Error("Clé publique VAPID absente.");
   const permission=await Notification.requestPermission();
   if(permission!=="granted")throw new Error("Autorisation refusée. Autorise les notifications dans les paramètres du navigateur.");
   const reg=await navigator.serviceWorker.register("/sw.js");
   let sub=await reg.pushManager.getSubscription();
   if(!sub)sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:urlBase64ToUint8Array(JDN_CONFIG.VAPID_PUBLIC_KEY)});
   await saveSubscription(sub);
   status.textContent="";status.hidden=true;
   enable.textContent="Notifications activées";disable.disabled=false;toast("Notifications push activées.");
  }catch(e){status.hidden=false;status.textContent=e.message||"Activation push impossible.";toast(status.textContent)}
  finally{const activeReg=await navigator.serviceWorker.getRegistration("/");const activeSub=await activeReg?.pushManager.getSubscription();enable.disabled=Notification.permission!=="granted"||!!activeSub}
 };
 disable.onclick=async()=>{
  disable.disabled=true;
  try{
   const reg=await navigator.serviceWorker.getRegistration("/");
   const sub=await reg?.pushManager.getSubscription();
   if(sub){
    const endpoint=sub.endpoint;
    const {error}=await state.client.from("push_subscriptions").delete().eq("user_id",state.user.id).eq("endpoint",endpoint);
    if(error)throw error;
    await sub.unsubscribe();
   }
   status.textContent="";status.hidden=true;
   enable.textContent="Activer les notifications";disable.disabled=true;toast("Notifications désactivées.");
  }catch(e){status.hidden=false;status.textContent=e.message||"Désactivation impossible."}
  finally{disable.disabled=false}
 };
}

async function uploadCampaignMedia(file,path,contentType,onProgress){
 const {data:{session},error:sessionError}=await state.client.auth.getSession();
 if(sessionError)throw sessionError;
 if(!session?.access_token)throw new Error("Votre session a expiré. Reconnectez-vous puis recommencez.");
 onProgress?.(5);
 const {data,error}=await state.client.storage.from("jdnexia-proofs").upload(path,file,{upsert:false,contentType,cacheControl:"3600"});
 if(error)throw new Error("Le transfert du média a échoué : "+error.message);
 onProgress?.(100);
 return data;
}
function money(v){return new Intl.NumberFormat("fr-FR").format(Number(v||0))+" FCFA"}
function esc(s){return String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
function statusPill(s){const map={pending:"En attente",pending_payment:"Paiement attendu",pending_review:"Lancement à valider",payment_review:"Paiement à vérifier",active:"Active",approved:"Approuvée",rejected:"Refusée",completed:"Terminée",submitted:"Preuve reçue",validated:"Validée",available:"Disponible",paid:"Payé",processing:"En traitement",payment_review:"Paiement à vérifier",pending_review:"En attente de validation",assigned:"Attribuée",in_progress:"En cours"};const cls=["validated","approved","active","paid"].includes(s)?"good":["rejected"].includes(s)?"bad":"wait";return `<span class="pill ${cls}">${map[s]||esc(s||"—")}</span>`}
function configured(){const c=window.JDN_CONFIG||{};return c.SUPABASE_URL?.startsWith("https://")&&!c.SUPABASE_URL.includes("TON-PROJET")&&c.SUPABASE_ANON_KEY&&!c.SUPABASE_ANON_KEY.includes("COLLE_ICI")}
async function init(){
 const intro=$("#introSplash");if(intro){let introClosed=false;const closeIntro=()=>{if(introClosed)return;introClosed=true;intro.remove();document.body.classList.add("intro-complete")};intro.addEventListener("animationend",e=>{if(e.animationName==="introExit")closeIntro()});window.setTimeout(closeIntro,5200)}else{document.body.classList.add("intro-complete")}
 $("#year").textContent=new Date().getFullYear();
 if(!configured()||!window.supabase){$("#connectionState").textContent="Supabase à configurer";return}
 state.client=window.supabase.createClient(JDN_CONFIG.SUPABASE_URL,JDN_CONFIG.SUPABASE_ANON_KEY);
 $("#connectionState").textContent="Service prêt";$("#connectionState").classList.add("online");
 // Restaurer la session Supabase persistante au retour sur le site.
 // La session reste active tant que l'utilisateur ne choisit pas Déconnexion.
 showPublic();
 state.client.auth.onAuthStateChange((event)=>{
  if(event==="PASSWORD_RECOVERY"){showPasswordUpdate();return}
  if(event==="SIGNED_OUT"){setTimeout(showPublic,0)}
 });
 const {data:{session},error:sessionError}=await state.client.auth.getSession();
 if(sessionError){console.error("Restauration de session impossible:",sessionError);return}
 if(session?.user){
  try{await loadUser(session.user)}
  catch(error){console.error("Ouverture de la session impossible:",error);showPublic();toast("Session mémorisée, mais impossible de charger le compte. Reconnecte-toi.")}
 }
}
function showPasswordUpdate(){ $("#loginBtn").classList.add("hidden");$("#registerBtn").classList.add("hidden");$("#publicView").classList.add("hidden");$("#appView").classList.add("hidden");$("#authView").classList.remove("hidden");$("#authTitle").textContent="Choisir un nouveau mot de passe";$("#authDesc").textContent="Crée un mot de passe de 8 caractères minimum.";$("#authForm").innerHTML=`<label>Nouveau mot de passe<input id="newPassword" type="password" minlength="8" autocomplete="new-password" required></label><label>Confirmer le mot de passe<input id="confirmNewPassword" type="password" minlength="8" autocomplete="new-password" required></label><button class="btn primary full" type="submit" id="saveNewPassword">Enregistrer le nouveau mot de passe</button>`;$(" #forgotPasswordBtn".trim()).classList.add("hidden");$("#authSwitch").classList.add("hidden");$("#authForm").onsubmit=async e=>{e.preventDefault();const p=$("#newPassword").value,q=$("#confirmNewPassword").value;if(p.length<8){$("#authMessage").textContent="Le mot de passe doit contenir au moins 8 caractères.";return}if(p!==q){$("#authMessage").textContent="Les deux mots de passe ne correspondent pas.";return}const b=$("#saveNewPassword");b.disabled=true;const {error}=await state.client.auth.updateUser({password:p});if(error){$("#authMessage").textContent=error.message;b.disabled=false;return}$("#authMessage").textContent="Mot de passe modifié. Connexion à votre espace…";const {data}=await state.client.auth.getUser();if(data.user)await loadUser(data.user)}}
function setAuthHeaderMode(mode){const login=$("#loginBtn"),register=$("#registerBtn");if(!login||!register)return;login.classList.toggle("primary",mode==="login");login.classList.toggle("ghost",mode!=="login");register.classList.toggle("primary",mode==="register");register.classList.toggle("ghost",mode!=="register")}
function showPublic(){$("#publicView").classList.remove("hidden");$("#authView").classList.add("hidden");$("#appView").classList.add("hidden");$("#loginBtn").classList.remove("hidden");$("#registerBtn").classList.remove("hidden");$("#logoutBtn").classList.add("hidden");setAuthHeaderMode("register")}
function showAuth(mode){$("#loginBtn").classList.add("hidden");$("#registerBtn").classList.add("hidden");if(!configured()){toast("Configure d'abord l'URL et la clé publique Supabase dans config.js.");return}state.authMode=mode;setAuthHeaderMode(mode);$("#publicView").classList.add("hidden");$("#appView").classList.add("hidden");$("#authView").classList.remove("hidden");$("#authTitle").textContent=mode==="login"?"Connexion":"Créer un compte";$("#forgotPasswordBtn").classList.toggle("hidden",mode!=="login");$("#recoverByCodeBtn").classList.toggle("hidden",mode!=="login");$("#authDesc").textContent=mode==="login"?"Accédez à votre espace sécurisé.":"Rejoignez JDN ADMAX.";$("#authRole").classList.toggle("hidden",mode==="login");["authName","authPhone","authCity","authInterests","authReferral"].forEach(id=>{const el=$("#"+id);if(el){el.parentElement.classList.toggle("hidden",mode==="login");el.required=mode!=="login"&&(id==="authName"||id==="authPhone")}});$("#authTerms").parentElement.classList.toggle("hidden",mode==="login");$("#authTerms").required=mode!=="login";$("#authPassword").autocomplete=mode==="login"?"current-password":"new-password";$("#authSubmit").textContent=mode==="login"?"Se connecter":"S’inscrire et accéder à mon espace";$("#authSwitch").textContent=mode==="login"?"Créer un compte":"Déjà inscrit ? Se connecter";$("#authMessage").textContent=""}
async function loadUser(user){
 state.user=user;const {data,error}=await state.client.from("profiles").select("*").eq("id",user.id).single();
 if(error){toast("Profil introuvable. Vérifie le déclencheur SQL profiles.");return}
 if(data.is_suspended){await state.client.auth.signOut();state.user=null;state.profile=null;showPublic();toast("Ce compte est suspendu. Contacte l’administration.");return}state.profile=data;await refreshNotificationCount();if(state.notificationChannel)await state.client.removeChannel(state.notificationChannel);state.notificationChannel=state.client.channel("jdnexia-live-"+user.id).on("postgres_changes",{event:"INSERT",schema:"public",table:"notifications",filter:"user_id=eq."+user.id},payload=>{toast(payload.new.title||"Nouvelle notification");refreshNotificationCount();if(state.view==="notifications")render()}).on("postgres_changes",{event:"INSERT",schema:"public",table:"tracking_clicks"},()=>{if(["overview","reports"].includes(state.view))render()}).on("postgres_changes",{event:"UPDATE",schema:"public",table:"proofs"},()=>{if(["overview","reports","proofs"].includes(state.view))render()}).on("postgres_changes",{event:"UPDATE",schema:"public",table:"wallets",filter:"user_id=eq."+user.id},()=>{if(["overview","wallet","withdrawals"].includes(state.view))render()}).subscribe();$("#userName").textContent=data.full_name||user.email;$("#userRole").textContent=roleNames[data.role]||"Utilisateur";$("#userAvatar").textContent=(data.full_name||"J").slice(0,1).toUpperCase();
 $("#publicView").classList.add("hidden");$("#authView").classList.add("hidden");$("#appView").classList.remove("hidden");$("#loginBtn").classList.add("hidden");$("#registerBtn").classList.add("hidden");$("#logoutBtn").classList.remove("hidden");
 state.view=sessionStorage.getItem("jdn-admax-view")||"overview";if(state.profile.role!=="advertiser"&&state.view==="newcampaign")state.view="overview";buildNav();await render();
}
async function renderNotifications(root){
 setHead("Notifications");
 const {data,error}=await state.client.from("notifications").select("*").eq("user_id",state.user.id).order("created_at",{ascending:false}).limit(50);
 if(error)throw error;
 const rows=data||[];
 root.innerHTML=panel("Centre de notifications",rows.length?rows.map(n=>`<article class="notice ${n.read_at?"read":""}"><b>${esc(n.title)}</b><p>${esc(n.body)}</p><small>${new Date(n.created_at).toLocaleString("fr-FR")}</small>${!n.read_at?` <button class="btn ghost btn-small" data-read-notice="${n.id}">Marquer comme lue</button>`:""}</article>`).join(""):'<div class="empty">Aucune notification pour le moment.</div>');
 root.querySelectorAll("[data-read-notice]").forEach(b=>b.onclick=async()=>{const {error}=await state.client.from("notifications").update({read_at:new Date().toISOString()}).eq("id",b.dataset.readNotice).eq("user_id",state.user.id);if(error)toast(error.message);else{await refreshNotificationCount();render()}});
}
async function refreshNotificationCount(){if(!state.client||!state.user)return;const {count,error}=await state.client.from("notifications").select("id",{count:"exact",head:true}).eq("user_id",state.user.id).is("read_at",null);if(!error&&$("#notificationCount"))$("#notificationCount").textContent=String(count||0)}
function buildNav(){const nav=$("#sideNav");const icons={overview:"⌂",campaigns:"▣",newcampaign:"+",payments:"↗",reports:"▥",notifications:"♧",missions:"◎",proofs:"▤",wallet:"◈",withdrawals:"⇧",users:"♙",ledger:"≡"};nav.innerHTML=(navByRole[state.profile.role]||navByRole.publisher).map(([id,label])=>`<button class="nav-item ${state.view===id?"active":""}" data-view="${id}" aria-label="${label}"><span class="nav-icon" aria-hidden="true">${icons[id]||"•"}</span><span class="nav-label">${label}</span></button>`).join("");nav.querySelectorAll("button").forEach(b=>b.onclick=()=>{state.view=b.dataset.view;sessionStorage.setItem("jdn-admax-view",state.view);buildNav();render()})}
function setHead(title){$("#workspaceTitle").textContent=title;$("#workspaceEyebrow").textContent=roleNames[state.profile.role].toUpperCase()}
function stat(label,value,sub="") {return `<div class="stat"><small>${label}</small><strong>${value}</strong>${sub?`<small>${sub}</small>`:""}</div>`}
function panel(title,body,action=""){return `<section class="panel"><div class="panel-head"><h3>${title}</h3>${action}</div>${body}</section>`}
async function query(table,cols="*"){const {data,error}=await state.client.from(table).select(cols).order("created_at",{ascending:false}).limit(100);if(error)throw error;return data||[]}
async function render(){
 const role=state.profile.role,v=state.view,root=$("#dashboardContent");root.innerHTML='<div class="empty">Chargement des données…</div>';
 try{
  if(v==="notifications") await renderNotifications(root);
  else if(role==="advertiser") await renderAdvertiser(v,root);
  else if(role==="publisher") await renderPublisher(v,root);
  else if(role==="admin") await renderAdmin(v,root);
  else root.innerHTML='<div class="panel">Rôle non reconnu.</div>';
 }catch(e){root.innerHTML=`<div class="panel"><b>Impossible de charger cette section.</b><p class="hint">${esc(e.message||e)}</p></div>`}finally{if(v==="overview"&&state.user&&!root.querySelector("#pushStatus")){root.insertAdjacentHTML("beforeend",pushSettingsPanel());void bindPushSettings(root)}}
}
async function renderAdvertiser(v,root){
 const uid=state.user.id;
 const {data,error}=await state.client.from("campaigns").select("*").eq("advertiser_id",uid).order("created_at",{ascending:false});
 if(error)throw error;
 state.campaigns=data||[];
 if(v==="overview"){
  setHead("Tableau de bord");
  const valid=state.campaigns.filter(c=>!["pending_payment","rejected"].includes(c.status));
  const active=valid.filter(c=>c.status==="active").length;
  const deposited=valid.reduce((n,c)=>n+Number(c.budget||0),0);
  const reserve=valid.reduce((n,c)=>n+Number(c.publisher_envelope??Number(c.budget||0)*0.6),0);
  const spent=valid.reduce((n,c)=>n+Number(c.publisher_spent||0),0);
  const ids=state.campaigns.map(c=>c.id);
  let views=0,clicks=0;
  if(ids.length){
   const mr=await state.client.from("missions").select("id").in("campaign_id",ids);
   if(mr.error)throw mr.error;
   const mids=(mr.data||[]).map(m=>m.id);
   if(mids.length){
    const [cr,pr]=await Promise.all([
     state.client.from("tracking_clicks").select("id").in("mission_id",mids),
     state.client.from("proofs").select("views_approved").in("mission_id",mids).eq("status","validated")
    ]);
    if(cr.error)throw cr.error;
    if(pr.error)throw pr.error;
    clicks=(cr.data||[]).length;
    views=(pr.data||[]).reduce((n,p)=>n+Number(p.views_approved||0),0);
   }
  }
  root.innerHTML='<div class="dashboard-grid">'+stat("Campagnes actives",active)+stat("Budget engagé",money(deposited))+stat("Réserve diffuseurs",money(reserve))+stat("Budget consommé",money(spent))+stat("Vues validées",views.toLocaleString("fr-FR"))+stat("Clics suivis",clicks.toLocaleString("fr-FR"))+'</div>'+panel("Campagnes récentes",campaignTable(state.campaigns.slice(0,5)))+'<button class="btn primary" id="adCreateCampaign">Créer une campagne</button>';
  $("#adCreateCampaign")?.addEventListener("click",()=>{state.view="newcampaign";buildNav();render()});
 }else if(v==="campaigns"){
  setHead("Mes campagnes");
  root.innerHTML=panel("Historique des campagnes",campaignTable(state.campaigns),'<button class="btn primary btn-small" id="goNew">Nouvelle campagne</button>');
  $("#goNew")?.addEventListener("click",()=>{state.view="newcampaign";buildNav();render()});
 }else if(v==="reports"){
  setHead("Statistiques des campagnes");
  const ids=state.campaigns.map(c=>c.id);
  let missions=[],proofs=[],clicks=[];
  if(ids.length){
   const mr=await state.client.from("missions").select("id,campaign_id,publisher_id").in("campaign_id",ids);
   if(mr.error)throw mr.error;
   missions=mr.data||[];
   const mids=missions.map(m=>m.id);
   if(mids.length){
    const [pr,cl]=await Promise.all([
     state.client.from("proofs").select("id,mission_id,views_approved,status,created_at,reward_amount,review_note,proof_url").in("mission_id",mids).order("created_at",{ascending:false}),
     state.client.from("tracking_clicks").select("mission_id,visitor_hash,clicked_at,clicked_on,rewarded_at").in("mission_id",mids).order("clicked_at",{ascending:false})
    ]);
    if(pr.error)throw pr.error;
    if(cl.error)throw cl.error;
    proofs=pr.data||[];
    clicks=cl.data||[];
   }
  }
  const cards=state.campaigns.map(c=>{
   const ms=missions.filter(m=>m.campaign_id===c.id),mids=ms.map(m=>m.id);
   const ps=proofs.filter(p=>mids.includes(p.mission_id));
   const cs=clicks.filter(x=>mids.includes(x.mission_id));
   const approved=ps.filter(p=>p.status==="validated");
   const totalViews=approved.reduce((n,p)=>n+Number(p.views_approved||0),0);
   const unique=new Set(cs.map(x=>x.visitor_hash).filter(Boolean)).size;
   return '<article class="panel"><h3>'+esc(c.name)+'</h3><div class="dashboard-grid">'+stat("Vues validées",totalViews)+stat("Clics suivis",cs.length)+stat("Visiteurs uniques",unique)+stat("Preuves validées",approved.length)+'</div><p class="hint">Début : '+(c.starts_at?new Date(c.starts_at).toLocaleDateString("fr-FR"):"En attente")+' · Fin : '+(c.ends_at?new Date(c.ends_at).toLocaleDateString("fr-FR"):"—")+'</p></article>';
  }).join("");
  root.innerHTML=panel("Résultats de vos campagnes",cards||'<div class="empty">Aucune campagne enregistrée.</div>');
 }else if(v==="newcampaign"){
  setHead("Créer une campagne");
  root.innerHTML=panel("Informations de la publicité",`<form id="campaignCreateForm" class="form-grid">
   <label>Nom de la campagne<input name="name" required minlength="3" maxlength="100" placeholder="Ex. Promotion de ma boutique"></label>
   <label>Budget total (FCFA)<input name="budget" type="number" min="1000" step="1" required placeholder="1000"></label>
   <label>Durée<select name="duration_days" required><option value="1">1 jour</option><option value="3">3 jours</option><option value="7" selected>7 jours</option><option value="15">15 jours</option><option value="30">30 jours</option></select></label>
   <div class="wide"><span class="field-label">Plateformes de diffusion</span><div class="platform-checks"><label><input type="checkbox" name="platforms" value="WhatsApp" checked> WhatsApp</label><label><input type="checkbox" name="platforms" value="Facebook"> Facebook</label><label><input type="checkbox" name="platforms" value="Messenger"> Messenger</label><label><input type="checkbox" name="platforms" value="Telegram"> Telegram</label><label><input type="checkbox" name="platforms" value="TikTok"> TikTok</label><label><input type="checkbox" name="platforms" value="Instagram"> Instagram</label></div></div>
   <label class="wide">Texte publicitaire<textarea name="description" rows="4" required minlength="3" placeholder="Présente ton produit ou service…"></textarea></label>
   <div class="wide destination-phone-field"><label for="campaignWhatsappNumber">Numéro WhatsApp de destination</label><div class="wa-number-control"><span class="wa-prefix">https://wa.me/242</span><input id="campaignWhatsappNumber" name="destination_phone" type="tel" inputmode="numeric" autocomplete="tel-national" required placeholder="06 123 45 67"></div><small class="hint">Le préfixe Congo est déjà ajouté. Saisis ton numéro sans +242.</small><a id="campaignWhatsappPreview" class="campaign-link-preview" href="#" target="_blank" rel="noopener" aria-disabled="true">Le lien WhatsApp apparaîtra ici.</a></div>
   <div class="wide media-picker"><span class="field-label">Visuel de la campagne (facultatif)</span><input id="campaignMediaFile" name="media_file" type="file" accept=".jpg,.jpeg,.png,.webp,.mp4,.webm,image/jpeg,image/png,image/webp,video/mp4,video/webm" hidden><button class="btn ghost media-select" type="button" id="chooseCampaignMedia">＋ Choisir une image ou une vidéo</button><p class="hint" id="campaignMediaName">Formats acceptés : JPG, PNG, WEBP, MP4 et WEBM · 50 Mo maximum.</p><div id="campaignMediaPreview" class="media-preview"></div><button class="btn ghost full" type="button" id="shareCampaignMedia" disabled>Partager le visuel sur WhatsApp</button><p class="hint">Sur téléphone compatible, choisis WhatsApp dans le menu de partage pour joindre directement la photo ou la vidéo.</p></div>
   <label>Ville ciblée (facultatif)<input name="target_city" placeholder="Brazzaville"></label>
   <label>Centres d’intérêt (facultatif)<input name="target_interests" placeholder="mode, beauté, restauration"></label>
   <div class="wide campaign-guidance"><h4>Conditions commerciales et modalités de facturation</h4>
   <div class="price-grid"><div><strong>2 FCFA</strong><span>par vue validée</span></div><div><strong>1 FCFA</strong><span>par clic WhatsApp qualifié</span></div></div>
   <p><strong>Facturation des résultats.</strong> Chaque vue validée est facturée 2 FCFA. Sur ce montant, 1 FCFA rémunère le diffuseur et 1 FCFA revient à JDN ADMAX au titre de la gestion de la plateforme et de ses frais d’exploitation. Chaque clic WhatsApp qualifié est facturé 1 FCFA supplémentaire, réparti à parts égales : 0,50 FCFA pour le diffuseur et 0,50 FCFA pour JDN ADMAX.</p>
   <p><strong>Définition d’un clic qualifié.</strong> Il s’agit d’un clic unique, détecté et enregistré sur le lien de destination WhatsApp associé à votre publicité. Le suivi confirme l’ouverture du lien, mais ne permet pas à lui seul de certifier qu’un message a été envoyé.</p>
   <div class="budget-explainer"><strong>Un budget adapté à vos objectifs</strong><p>Vous choisissez librement le montant de votre investissement, à partir de 1 000 FCFA. Il n’existe pas de paliers obligatoires : 1 250 FCFA, 1 500 FCFA, 2 350 FCFA ou tout autre montant entier supérieur au minimum sont acceptés.</p><p id="campaignEstimate">Estimation indicative : avec 1 250 FCFA, le budget pourrait financer jusqu’à 625 vues validées à 2 FCFA, si aucun clic WhatsApp qualifié supplémentaire n’est facturé. Les résultats réels varient selon les clics enregistrés et les validations.</p></div>
   <p><strong>Durée de diffusion.</strong> La durée sélectionnée (1, 3, 7, 15 ou 30 jours) correspond à la période maximale pendant laquelle votre campagne est éligible à la diffusion. Elle ne constitue ni une promesse de dépense intégrale, ni une garantie que le budget sera consommé le dernier jour. La diffusion progresse au rythme des missions réalisées et des résultats validés. Elle prend fin dès que le budget disponible est épuisé ou lorsque la période sélectionnée arrive à échéance. Tout solde non consommé à l’échéance reste soumis aux conditions de gestion et de remboursement applicables.</p>
   <p><strong>Mise en ligne.</strong> Votre campagne est d’abord soumise au contrôle de JDN ADMAX. Sa diffusion débute uniquement après vérification effective du paiement et validation de son contenu par l’administration.</p>
   <button class="btn primary full" type="submit" id="campaignCreateSubmit">Enregistrer la campagne</button><p id="campaignCreateMessage" class="message" role="status"></p></div>
  </form>`);
   const mediaInput=$("#campaignMediaFile"),mediaButton=$("#chooseCampaignMedia"),mediaName=$("#campaignMediaName"),mediaPreview=$("#campaignMediaPreview"),shareCampaignMedia=$("#shareCampaignMedia"),phoneInput=$("#campaignWhatsappNumber"),phonePreview=$("#campaignWhatsappPreview");let mediaPreviewUrl=null;const normalizedWhatsapp=()=>{let digits=String(phoneInput?.value||"").replace(/\D/g,"");if(digits.startsWith("242"))digits=digits.slice(3);if(digits.startsWith("0"))digits=digits.slice(1);return digits.length>=8&&digits.length<=9?"242"+digits:""};const updateWhatsappPreview=()=>{const n=normalizedWhatsapp(),url=n?"https://wa.me/"+n:"";if(phonePreview){phonePreview.href=url||"#";phonePreview.textContent=url||"Le lien WhatsApp apparaîtra ici.";phonePreview.setAttribute("aria-disabled",url?"false":"true")}};phoneInput?.addEventListener("input",updateWhatsappPreview);updateWhatsappPreview();mediaButton?.addEventListener("click",()=>mediaInput?.click());mediaInput?.addEventListener("change",()=>{const file=mediaInput.files?.[0];if(mediaPreviewUrl){URL.revokeObjectURL(mediaPreviewUrl);mediaPreviewUrl=null}mediaPreview.innerHTML="";if(shareCampaignMedia)shareCampaignMedia.disabled=!file;if(!file){mediaName.textContent="Formats acceptés : JPG, PNG, WEBP, MP4 et WEBM · 50 Mo maximum.";return}mediaName.textContent=file.name+" · "+(file.size/1048576).toFixed(1)+" Mo";mediaPreviewUrl=URL.createObjectURL(file);if(file.type.startsWith("video/")||/\.(mp4|webm)$/i.test(file.name)){mediaPreview.innerHTML=`<video controls playsinline preload="metadata" src="${mediaPreviewUrl}"></video>`}else if(file.type.startsWith("image/")||/\.(jpe?g|png|webp)$/i.test(file.name)){mediaPreview.innerHTML=`<img src="${mediaPreviewUrl}" alt="Aperçu du visuel sélectionné">`}});shareCampaignMedia?.addEventListener("click",async()=>{const file=mediaInput?.files?.[0],number=normalizedWhatsapp();if(!number){toast("Saisis un numéro WhatsApp congolais valide.");phoneInput?.focus();return}if(!file){toast("Choisis d’abord une photo ou une vidéo.");return}const shareText="Bonjour ! Voici ma publicité. Contact WhatsApp : https://wa.me/"+number;try{if(navigator.share&&navigator.canShare?.({files:[file]})){await navigator.share({files:[file],title:"Publicité JDN ADMAX",text:shareText});toast("Menu de partage ouvert. Choisis WhatsApp et le destinataire.")}else{window.open("https://wa.me/"+number+"?text="+encodeURIComponent(shareText+"\nLe visuel est à joindre depuis ton téléphone."),"_blank","noopener");toast("WhatsApp ouvert. Joins le visuel manuellement dans la conversation.")}}catch(err){if(err?.name!=="AbortError")toast("Partage indisponible : "+(err.message||"réessaie."))}});
  const durationInput=$("#campaignCreateForm [name=duration_days]"),budgetInput=$("#campaignCreateForm [name=budget]"),estimate=$("#campaignEstimate");
  const updateCampaignEstimate=()=>{const amount=Math.max(0,Math.floor(Number(budgetInput.value)||0));if(estimate){const views=Math.floor(amount/2);estimate.textContent=amount>=1000?"Estimation indicative : "+money(amount)+" peut financer jusqu’à "+views.toLocaleString("fr-FR")+" vues validées à 2 FCFA, hors frais additionnels liés aux clics WhatsApp qualifiés. Le volume réel peut donc être inférieur.":"Saisissez un budget d’au moins 1 000 FCFA pour afficher une estimation.";}};
  budgetInput?.addEventListener("input",updateCampaignEstimate);durationInput?.addEventListener("change",()=>{budgetInput.min="1000";updateCampaignEstimate()});updateCampaignEstimate();
  $("#campaignCreateForm").onsubmit=async e=>{
   e.preventDefault();const form=e.currentTarget,f=new FormData(form),button=$("#campaignCreateSubmit"),msg=$("#campaignCreateMessage");button.disabled=true;msg.textContent="Enregistrement de la campagne…";
   try{
    const budget=Number(f.get("budget")),duration=Number(f.get("duration_days"));
    if(!Number.isSafeInteger(budget)||budget<1000)throw new Error("Le montant doit être un nombre entier d’au moins 1 000 FCFA. Tous les montants personnalisés sont acceptés.");
    const platforms=Array.from(form.querySelectorAll('input[name="platforms"]:checked')).map(o=>o.value);
    if(!platforms.length)throw new Error("Choisis au moins une plateforme.");const whatsappNumber=normalizedWhatsapp();if(!whatsappNumber)throw new Error("Saisis un numéro WhatsApp congolais valide (sans +242).");const destinationUrl="https://wa.me/"+whatsappNumber;
    let mediaPath=null;const file=f.get("media_file");
    if(file&&file.size){
     if(file.size>52428800)throw new Error("Le fichier dépasse la limite autorisée de 50 Mo.");
     const ext=(file.name.split(".").pop()||"").toLowerCase();
     const mimeByExtension={jpg:"image/jpeg",jpeg:"image/jpeg",png:"image/png",webp:"image/webp",mp4:"video/mp4",webm:"video/webm"};
     const allowedMediaTypes=["image/jpeg","image/png","image/webp","video/mp4","video/webm"];const mediaType=(mimeByExtension[ext]&&(!file.type||file.type==="application/octet-stream"||!allowedMediaTypes.includes(file.type)))?mimeByExtension[ext]:file.type;
     if(!["image/jpeg","image/png","image/webp","video/mp4","video/webm"].includes(mediaType))throw new Error("Format non pris en charge. Utilise une image JPG, PNG, WEBP ou une vidéo MP4/WEBM.");
     const safe=file.name.replace(/[^a-z0-9._-]/gi,"_");mediaPath=state.user.id+"/campaigns/"+Date.now()+"-"+safe;
     if(mediaType.startsWith("video/")){
      msg.textContent="Préparation du transfert vidéo…";
      await uploadCampaignMedia(file,mediaPath,mediaType,percent=>{msg.textContent="Téléversement de la vidéo : "+percent+" %";});
      msg.textContent="Vidéo envoyée. Enregistrement de la campagne…";
     }else{
      msg.textContent="Téléversement de l’image en cours…";
      const {error:upError}=await state.client.storage.from("jdnexia-proofs").upload(mediaPath,file,{upsert:false,contentType:mediaType,cacheControl:"3600"});
      if(upError)throw new Error("Le téléversement a échoué : "+upError.message+". Vérifie la connexion et réessaie.");
     }
    }
    const interests=String(f.get("target_interests")||"").split(",").map(x=>x.trim().toLowerCase()).filter(Boolean);
    const {data,error}=await state.client.rpc("advertiser_create_campaign",{p_name:f.get("name"),p_description:f.get("description"),p_budget:budget,p_platforms:platforms,p_duration_days:duration,p_destination_url:destinationUrl,p_media_url:mediaPath,p_objective:"reach",p_region:"Congo",p_target_interests:interests,p_target_city:f.get("target_city")||null});
    if(error)throw error;if(!data)throw new Error("La campagne n’a pas été confirmée par le serveur.");
    toast("Campagne créée. Passe maintenant à l’étape de paiement.");state.view="payments";sessionStorage.setItem("jdn-admax-view",state.view);buildNav();await render();
   }catch(err){msg.textContent=err.message||"Impossible de créer la campagne.";toast(msg.textContent)}
   finally{button.disabled=false}
  };
 }else if(v==="payments"){
  setHead("Paiements");
  const {data:payments,error:paymentError}=await state.client.from("payments").select("*").eq("advertiser_id",uid).order("created_at",{ascending:false});if(paymentError)throw paymentError;
  const unpaid=state.campaigns.filter(c=>["pending_payment","payment_review"].includes(c.status)&&!(payments||[]).some(p=>p.campaign_id===c.id&&["submitted","confirmed"].includes(p.status)));
  const paymentForm=unpaid.length?panel("Déclarer un paiement",`<form id="advertiserPaymentForm" class="form-grid">
   <label>Campagne<select name="campaign_id" required>${unpaid.map(c=>`<option value="${c.id}" data-budget="${c.budget}">${esc(c.name)} — ${money(c.budget)}</option>`).join("")}</select></label>
   <label>Montant transféré (FCFA)<input name="amount" type="number" min="1000" step="1" required></label>
   <label>Moyen de paiement<select name="method" required><option>Airtel Money</option><option>MTN Mobile Money</option></select></label>
   <label>Référence de transaction<input name="transaction_reference" required minlength="3" placeholder="Référence du transfert"></label>
   <label class="wide">Capture du reçu (facultatif)<input name="proof_file" type="file" accept="image/jpeg,image/png,image/webp"></label>
   <div class="wide"><p class="hint">Effectue d’abord le transfert avec les coordonnées officielles communiquées par JDN ADMAX. L’administration vérifiera réellement la réception avant de créditer la campagne.</p><button class="btn primary full" id="advertiserPaymentSubmit" type="submit">Envoyer le paiement à vérifier</button><p id="advertiserPaymentMessage" class="message" role="status"></p></div>
  </form>`):panel("Paiements",'<div class="empty">Aucune campagne en attente de paiement.</div>');
  const history=payments?.length?`<div class="table-wrap"><table><thead><tr><th>Date</th><th>Campagne</th><th>Montant</th><th>Moyen</th><th>Référence</th><th>Statut</th><th>Note de contrôle</th></tr></thead><tbody>${payments.map(p=>{const c=state.campaigns.find(x=>x.id===p.campaign_id);return `<tr><td>${new Date(p.created_at).toLocaleDateString("fr-FR")}</td><td>${esc(c?.name||"Campagne")}</td><td>${money(p.amount)}</td><td>${esc(p.method)}</td><td>${esc(p.transaction_reference)}</td><td>${statusPill(p.status)}</td><td>${esc(p.review_note||"—")}</td></tr>`}).join("")}</tbody></table></div>`:'<div class="empty">Aucun paiement déclaré pour le moment.</div>';
  root.innerHTML=paymentForm+panel("Historique des paiements",history);
  const form=$("#advertiserPaymentForm");if(form)form.onsubmit=async e=>{
   e.preventDefault();const f=new FormData(form),button=$("#advertiserPaymentSubmit"),msg=$("#advertiserPaymentMessage");button.disabled=true;msg.textContent="Envoi du paiement…";
   try{
    const campaign=state.campaigns.find(c=>c.id===f.get("campaign_id"));const amount=Number(f.get("amount"));if(!campaign||amount!==Number(campaign.budget))throw new Error("Le montant doit correspondre exactement au budget de la campagne.");
    let proofPath=null;const file=f.get("proof_file");if(file&&file.size){if(file.size>5242880||!["image/jpeg","image/png","image/webp"].includes(file.type))throw new Error("Le reçu doit être une image JPG, PNG ou WEBP de 5 Mo maximum.");const safe=file.name.replace(/[^a-z0-9._-]/gi,"_");proofPath=state.user.id+"/payment-proofs/"+Date.now()+"-"+safe;const {error:upError}=await state.client.storage.from("jdnexia-proofs").upload(proofPath,file,{upsert:false,contentType:file.type});if(upError)throw upError;}
    const {error}=await state.client.from("payments").insert({campaign_id:campaign.id,advertiser_id:uid,amount,method:f.get("method"),transaction_reference:String(f.get("transaction_reference")).trim(),proof_url:proofPath,status:"submitted"});
    if(error)throw error;toast("Paiement envoyé pour vérification.");await render();
   }catch(err){msg.textContent=err.message||"Impossible d’envoyer le paiement.";toast(msg.textContent)}
   finally{button.disabled=false}
  };
 }
}
async function renderPublisher(v,root){
 if(v==="overview"||v==="missions"){const {data,error}=await state.client.from("missions").select("*,campaigns(name,platforms,description,destination_url,media_url)").eq("publisher_id",state.user.id).order("created_at",{ascending:false});if(error)throw error;state.missions=data||[];for(const mission of state.missions){const media=mission.campaigns?.media_url;if(media){if(/^https?:/i.test(media))mission.campaigns.media_href=media;else{const {data:signed}=await state.client.storage.from("jdnexia-proofs").createSignedUrl(media,3600);mission.campaigns.media_href=signed?.signedUrl||""}}}if(v==="overview"){
const open=state.missions.filter(m=>["assigned","in_progress"].includes(m.status)).length;
const {data:w}=await state.client.from("wallets").select("available_balance,pending_balance").eq("user_id",state.user.id).maybeSingle();
const mids=state.missions.map(m=>m.id);let approvedViews=0,trackedClicks=0;
if(mids.length){const [pr,cl]=await Promise.all([state.client.from("proofs").select("views_approved").eq("publisher_id",state.user.id).eq("status","validated"),state.client.from("tracking_clicks").select("id").in("mission_id",mids)]);if(pr.error)throw pr.error;if(cl.error)throw cl.error;approvedViews=(pr.data||[]).reduce((n,x)=>n+Number(x.views_approved||0),0);trackedClicks=(cl.data||[]).length}
setHead("Accueil");
 const missionCampaignGroups=new Map();state.missions.forEach(m=>{const key=m.campaign_id||m.id;if(!missionCampaignGroups.has(key))missionCampaignGroups.set(key,[]);missionCampaignGroups.get(key).push(m)});const missionCards=Array.from(missionCampaignGroups.values()).slice(0,4).map(items=>{const m=items[0],campaign=m.campaigns||{},platforms=items.map(x=>esc(x.platform||"Réseau social")).join(" · ");return '<article class="pub-mission-card"><div class="pub-mission-top"><span class="pub-platform">'+platforms+'</span>'+statusPill(items.every(x=>x.status==="assigned")?"assigned":items.some(x=>x.status==="in_progress")?"in_progress":items[0].status)+'</div><h4>'+esc(campaign.name||"Mission publicitaire")+'</h4><p>'+esc((campaign.description||"Publie cette publicité sur les canaux indiqués.").replace(/^\[FORMAT:[^\]]+\]\s*/,"").slice(0,105))+'</p><div class="pub-mission-bottom"><span>'+items.length+' mission(s) de diffusion</span><b>'+items.map(x=>esc(x.platform)).join(" / ")+'</b></div></article>'}).join("");
root.innerHTML='<section class="pub-welcome"><div><small>ESPACE DIFFUSEUR</small><h2>Bienvenue, '+esc((state.profile.full_name||"Diffuseur").split(" ")[0])+' !</h2><p>Prêt à faire grandir tes gains aujourd’hui ?</p></div><div class="pub-avatar">'+esc((state.profile.full_name||"J").slice(0,1).toUpperCase())+'</div></section><section class="pub-earnings-card"><div class="pub-earnings-heading"><span>Mes gains disponibles</span><span>◈</span></div><strong>'+money(w?.available_balance)+'</strong><div class="pub-earnings-bottom"><div><small>En attente</small><b>'+money(w?.pending_balance)+'</b></div><div><small>Vues validées</small><b>'+approvedViews.toLocaleString("fr-FR")+'</b></div></div></section><div class="pub-quick-stats"><div><small>Missions reçues</small><b>'+state.missions.length+'</b></div><div><small>Missions ouvertes</small><b>'+open+'</b></div><div><small>Clics suivis</small><b>'+trackedClicks+'</b></div></div><section class="pub-section-card"><div class="pub-section-heading"><h3>Mes missions</h3><button class="ad-text-button" id="pubSeeMissions">Tout voir</button></div>'+(missionCards||'<div class="empty">Aucune mission attribuée pour le moment.</div>')+'</section><section class="pub-highlight-card"><div><small>COMMUNAUTÉ JDN</small><h3>Invite tes amis et gagne des bonus</h3><p>Ton code : <b>'+esc(state.profile.referral_code||"—")+'</b></p></div><button class="btn ghost btn-small" data-copy-referral="'+esc(state.profile.referral_code||"")+'">Copier</button></section>';
$("#pubSeeMissions")?.addEventListener("click",()=>{state.view="missions";buildNav();render()});
root.innerHTML+=pushSettingsPanel();bindPushSettings(root);
}else{setHead("Mes missions");root.innerHTML=panel("Missions attribuées",missionTable(state.missions))}}
 else if(v==="proofs"){setHead("Mes preuves");const {data,error}=await state.client.from("proofs").select("*,missions(campaigns(name))").eq("publisher_id",state.user.id).order("created_at",{ascending:false});if(error)throw error;root.innerHTML=panel("Preuves envoyées",proofTable(data||[]))}
 else if(v==="wallet"||v==="withdrawals"){
  const {data:w,error:walletError}=await state.client.from("wallets").select("available_balance,pending_balance").eq("user_id",state.user.id).maybeSingle();
  if(walletError)throw walletError;
  const {data:ledger,error:ledgerError}=await state.client.from("ledger_entries").select("*").eq("user_id",state.user.id).order("created_at",{ascending:false}).limit(30);
  if(ledgerError)throw ledgerError;
  setHead(v==="wallet"?"Portefeuille":"Retraits");
  let withdrawalHistory="";
  if(v==="withdrawals"){
   const {data:withdrawals,error:withdrawalError}=await state.client.from("withdrawals").select("id,amount,method,phone,holder_name,status,transfer_reference,created_at,processed_at").eq("user_id",state.user.id).order("created_at",{ascending:false}).limit(30);
   if(withdrawalError)throw withdrawalError;
   withdrawalHistory=panel("Mes demandes de retrait",(withdrawals||[]).length?`<div class="table-wrap"><table><thead><tr><th>Date</th><th>Montant</th><th>Moyen</th><th>Numéro</th><th>Statut</th><th>Référence du transfert</th></tr></thead><tbody>${withdrawals.map(x=>`<tr><td>${new Date(x.created_at).toLocaleDateString("fr-FR")}</td><td><strong>${money(x.amount)}</strong></td><td>${esc(x.method)}</td><td>${esc(x.phone)}</td><td>${statusPill(x.status)}</td><td>${esc(x.transfer_reference||"En attente du traitement")}</td></tr>`).join("")}</tbody></table></div>`:'<div class="empty">Tu n’as pas encore effectué de demande de retrait.</div>');
  }
  root.innerHTML=`<div class="dashboard-grid">${stat("Solde disponible",money(w?.available_balance))}${stat("Solde en attente",money(w?.pending_balance))}${stat("Seuil minimum","100 FCFA")}${stat("Moyens de retrait","Airtel Money et MTN")}</div>${v==="withdrawals"?panel("Demander un retrait",`<form id="withdrawForm" class="form-grid" novalidate><label>Montant à retirer (FCFA)<input name="amount" type="number" inputmode="numeric" min="100" step="1" required placeholder="Minimum 100 FCFA"></label><label>Moyen de paiement<select name="method" required><option value="Airtel Money">Airtel Money</option><option value="MTN Mobile Money">MTN Mobile Money</option></select></label><label class="wide">Numéro du compte Mobile Money<input name="phone" type="tel" inputmode="tel" required minlength="6" placeholder="Ex. 06..."></label><label class="wide">Nom du titulaire du compte<input name="holder_name" required minlength="2" autocomplete="name" placeholder="Nom affiché sur le compte Airtel / MTN"></label><div class="wide"><p class="hint">Le montant sera réservé dès l’envoi de la demande. L’administration effectue le transfert manuellement. Tu recevras le statut et la référence de paiement dans cet espace.</p><button class="btn primary full" id="withdrawSubmit" type="submit">Confirmer ma demande de retrait</button><p id="withdrawMessage" class="message" role="status" aria-live="polite"></p></div></form>`):""}${withdrawalHistory}${panel("Historique financier",ledgerTable(ledger||[]))}`;
  if(v==="withdrawals"){const form=$("#withdrawForm");if(form)form.addEventListener("submit",requestWithdrawal)}
}
}
function campaignTable(rows){
 if(!rows||!rows.length)return '<div class="empty">Aucune campagne enregistrée pour le moment.</div>';
 return '<div class="table-wrap"><table><thead><tr><th>Campagne</th><th>Budget</th><th>Durée</th><th>Statut</th><th>Créée le</th></tr></thead><tbody>'+rows.map(c=>{
  const duration=c.duration_days??c.duration??"—";
  const date=c.created_at?new Date(c.created_at).toLocaleDateString("fr-FR"):"—";
  return '<tr><td><strong>'+esc(c.name||"Campagne sans nom")+'</strong></td><td>'+money(c.budget||0)+'</td><td>'+esc(String(duration))+(duration==="—"?"":" jours")+'</td><td>'+statusPill(c.status)+'</td><td>'+date+'</td></tr>';
 }).join("")+'</tbody></table></div>';
}
function missionTable(rows){
 if(!rows.length)return '<div class="empty">Aucune mission attribuée pour le moment.</div>';
 const groups=new Map();
 rows.forEach(m=>{const key=m.campaign_id||m.campaigns?.name||m.id;if(!groups.has(key))groups.set(key,[]);groups.get(key).push(m)});
 return '<div class="mission-groups">'+Array.from(groups.values()).map(items=>{
  const first=items[0],campaign=first.campaigns||{};
  const desc=(campaign.description||"").replace(/^\\[FORMAT:[^\\]]+\\]\\s*/,"").slice(0,180);
  const platforms=items.map(m=>{
   let actions=campaign.media_href?'<a class="btn ghost btn-small" href="'+esc(campaign.media_href)+'" target="_blank" rel="noopener">Voir le média</a>':"";
   actions+='<a class="btn ghost btn-small" href="'+esc(location.origin+"/track.html?t="+encodeURIComponent(m.tracking_token||""))+'" target="_blank" rel="noopener">Ouvrir le lien suivi ↗</a><button class="btn ghost btn-small" data-copy-track="'+esc(m.tracking_token)+'">Copier le lien</button>';
   if(m.status==="assigned")actions+='<button class="btn primary btn-small" data-accept-mission="'+m.id+'">Accepter</button>';
   else if(m.status==="in_progress")actions+=(campaign.media_url?'<button class="btn ghost btn-small" data-share-mission="'+m.id+'">Partager média + lien</button><button class="btn ghost btn-small" data-download-media="'+m.id+'">Télécharger média</button>':"")+'<button class="btn ghost btn-small" data-download-text="'+m.id+'">Texte publicitaire</button><button class="btn primary btn-small" data-proof="'+m.id+'">Envoyer la preuve</button>';
   return '<article class="mission-platform-row"><div class="mission-platform-info"><b>'+esc(m.platform)+'</b>'+statusPill(m.status)+'</div><div class="mission-platform-actions">'+actions+'</div></article>';
  }).join("");
  return '<section class="mission-group"><header class="mission-group-head"><div><small>UNE CAMPAGNE PUBLICITAIRE</small><h4>'+esc(campaign.name||"Campagne")+'</h4><p>'+esc(desc)+'</p></div><span class="mission-count">'+items.length+' plateforme(s)</span></header><div class="mission-platform-list">'+platforms+'</div></section>';
 }).join("")+'</div>';
}
function proofTable(rows){if(!rows.length)return '<div class="empty">Aucune preuve soumise.</div>';return `<div class="table-wrap"><table><thead><tr><th>Mission</th><th>Vues déclarées</th><th>Clics déclarés</th><th>Statut</th><th>Gain</th><th>Note</th></tr></thead><tbody>${rows.map(p=>`<tr><td>${esc(p.missions?.campaigns?.name||p.mission_id)}</td><td>${p.views_claimed??"—"}</td><td>${p.clicks_claimed??0}</td><td>${statusPill(p.status)}</td><td>${money(p.reward_amount||0)}</td><td>${esc(p.review_note||"—")}</td></tr>`).join("")}</tbody></table></div>`}
function ledgerTable(rows){if(!rows.length)return '<div class="empty">Aucune opération financière.</div>';return `<div class="table-wrap"><table><thead><tr><th>Date</th><th>Opération</th><th>Montant</th><th>Statut</th></tr></thead><tbody>${rows.map(x=>`<tr><td>${new Date(x.created_at).toLocaleDateString("fr-FR")}</td><td>${esc(x.description||x.entry_type)}</td><td>${money(x.amount)}</td><td>${statusPill(x.status)}</td></tr>`).join("")}</tbody></table></div>`}
document.addEventListener("click",async e=>{const sm=e.target.closest("[data-share-mission]");if(sm){const mission=state.missions.find(x=>x.id===sm.dataset.shareMission),campaign=mission?.campaigns||{};if(!mission||!campaign.media_url){toast("Média de la campagne indisponible.");return}sm.disabled=true;try{let mediaUrl=campaign.media_href||campaign.media_url;if(!/^https?:/i.test(campaign.media_url)){const {data,error}=await state.client.storage.from("jdnexia-proofs").createSignedUrl(campaign.media_url,3600);if(error)throw error;mediaUrl=data?.signedUrl;if(!mediaUrl)throw new Error("Lien du média indisponible.")}const response=await fetch(mediaUrl);if(!response.ok)throw new Error("Impossible de récupérer le média.");const blob=await response.blob(),ext=(blob.type.split("/")[1]||campaign.media_url.split(".").pop()?.split("?")[0]||"jpg").replace(/[^a-z0-9]/gi,""),filename=((campaign.name||"publicite").replace(/[^a-z0-9_-]/gi,"_"))+"."+ext,file=new File([blob],filename,{type:blob.type||"application/octet-stream"}),trackUrl=location.origin+"/track.html?t="+encodeURIComponent(mission.tracking_token||""),description=(campaign.description||"").replace(/^\[FORMAT:[^\]]+\]\s*/,"").trim(),shareText=(campaign.name||"Publicité JDN ADMAX")+"\n"+description+"\nLien direct : "+trackUrl;if(navigator.share&&navigator.canShare?.({files:[file]})){await navigator.share({files:[file],title:campaign.name||"Publicité JDN ADMAX",text:shareText});toast("Partage ouvert : choisis WhatsApp puis « Mon statut ».")}else{const objectUrl=URL.createObjectURL(file),a=document.createElement("a");a.href=objectUrl;a.download=filename;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(objectUrl),2000);if(navigator.clipboard?.writeText)await navigator.clipboard.writeText(shareText);toast("Média téléchargé et lien copié. Ouvre WhatsApp Statut et ajoute les deux.")}}catch(err){if(err?.name!=="AbortError")toast(err.message||"Partage impossible.")}finally{sm.disabled=false}}const a=e.target.closest("[data-accept-mission]");if(a){a.disabled=true;state.client.rpc("publisher_accept_mission",{p_mission_id:a.dataset.acceptMission}).then(({error})=>{if(error)toast(error.message);else toast("Mission acceptée. Tu peux maintenant publier la publicité.");render()}).catch(err=>toast(err.message));}const dm=e.target.closest("[data-download-media]");if(dm){const m=state.missions.find(x=>x.id===dm.dataset.downloadMedia),c=m?.campaigns||{};if(m&&c.media_url){dm.disabled=true;try{let url=c.media_href||c.media_url;const filename=(c.name||"publicite").normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[^a-z0-9_-]/gi,"_");if(!/^https?:/i.test(c.media_url)){const {data,error}=await state.client.storage.from("jdnexia-proofs").createSignedUrl(c.media_url,3600,{download:filename});if(error)throw error;url=data?.signedUrl;if(!url)throw new Error("Lien de téléchargement indisponible.")}const response=await fetch(url);if(!response.ok)throw new Error("Téléchargement impossible.");const blob=await response.blob();const ext=(blob.type.split("/")[1]||c.media_url.split(".").pop()?.split("?")[0]||"bin").replace(/[^a-z0-9]/gi,"");const objectUrl=URL.createObjectURL(blob);const a=document.createElement("a");a.href=objectUrl;a.download=filename+"."+ext;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(objectUrl),1500);toast("Média téléchargé.")}catch(err){if(c.media_href){window.open(c.media_href,"_blank","noopener");toast("Ouverture du média : utilise le menu du navigateur pour le télécharger.")}else toast(err.message||"Échec du téléchargement.")}finally{dm.disabled=false}}}const dt=e.target.closest("[data-download-text]");if(dt){const m=state.missions.find(x=>x.id===dt.dataset.downloadText),c=m?.campaigns||{};if(m){const desc=(c.description||"").replace(/^\[FORMAT:[^\]]+\]\s*/,"").trim();const content="PUBLICITÉ — "+(c.name||"JDN ADMAX")+"\n\n"+desc+(c.destination_url?"\n\nLien de destination : "+c.destination_url:"");const blob=new Blob([content],{type:"text/plain;charset=utf-8"});const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download=((c.name||"publicite").replace(/[^a-z0-9_-]/gi,"_"))+".txt";document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);toast("Texte publicitaire téléchargé.")}}const b=e.target.closest("[data-proof]");if(b)openProofModal(b.dataset.proof);const c=e.target.closest("[data-copy-track]");if(c){const url=location.origin+"/track.html?t="+encodeURIComponent(c.dataset.copyTrack);if(navigator.clipboard?.writeText)navigator.clipboard.writeText(url).then(()=>toast("Lien personnel copié."),()=>toast(url));else toast(url)}const r=e.target.closest("[data-copy-referral]");if(r&&r.dataset.copyReferral){if(navigator.clipboard?.writeText)navigator.clipboard.writeText(r.dataset.copyReferral).then(()=>toast("Code de parrainage copié."));else toast(r.dataset.copyReferral)}});
 function openProofModal(missionId){const mission=state.missions.find(x=>x.id===missionId),campaign=mission?.campaigns||{},tracked=mission?.tracking_token?location.origin+"/track.html?t="+encodeURIComponent(mission.tracking_token):"";$("#modalContent").innerHTML=`<div class="proof-modal-head"><span class="proof-modal-kicker">JDN ADMAX · CONTRÔLE DE DIFFUSION</span><h3>Envoyer une preuve</h3><p>Campagne : <strong>${esc(campaign.name||"Publicité")}</strong> · ${esc(mission?.platform||"Plateforme")}</p></div><form id="proofForm" class="proof-form"><div class="proof-step"><label for="proofPostUrl">1. Lien du statut publié <span>(facultatif)</span></label><input id="proofPostUrl" name="post_url" type="url" inputmode="url" placeholder="https://..."><small>Colle ici le lien direct vers ta publication si le réseau le permet.</small></div><div class="proof-step"><label for="proofFile">2. Capture d’écran du statut <b class="required-mark">Obligatoire</b></label><input id="proofFile" name="proof_file" type="file" accept="image/jpeg,image/png,image/webp" required><small>Formats JPG, PNG ou WEBP · 5 Mo maximum. La capture doit montrer le statut et son nombre de vues.</small><div id="proofFileName" class="proof-file-name">Aucun fichier sélectionné</div></div><div class="proof-step"><label for="proofViews">3. Nombre de vues affiché</label><input id="proofViews" name="views_claimed" type="number" inputmode="numeric" min="0" value="0" required><small>Déclare le nombre visible sur ton statut après 24 heures. L’administration vérifiera la capture.</small></div><div class="proof-link-box"><strong>Ton lien de suivi personnel</strong><a href="${esc(tracked||"#")}" target="_blank" rel="noopener">${esc(tracked||"Lien indisponible")} ↗</a><small>Utilise ce lien pour suivre les clics. Un clic enregistré ne prouve pas l’envoi d’un message.</small><button class="btn ghost btn-small" type="button" id="copyProofTrack" ${tracked?"":"disabled"}>Copier le lien</button></div><div class="proof-step"><label for="proofNote">4. Commentaire <span>(facultatif)</span></label><textarea id="proofNote" name="note" rows="3" placeholder="Précision utile pour la vérification…"></textarea></div><p class="proof-reminder">Une vue est rémunérée uniquement après validation de la preuve. Les clics WhatsApp qualifiés sont suivis séparément.</p><button class="btn primary full" id="proofSubmit" type="submit">Envoyer la preuve à l’administration</button><p id="proofMessage" class="message" role="status" aria-live="polite"></p></form>`;$("#modal").classList.remove("hidden");$("#proofFile")?.addEventListener("change",e=>{$("#proofFileName").textContent=e.target.files?.[0]?.name||"Aucun fichier sélectionné"});$("#copyProofTrack")?.addEventListener("click",()=>{if(!tracked)return;navigator.clipboard?.writeText(tracked).then(()=>toast("Lien de suivi copié."),()=>toast(tracked))});$("#proofForm").onsubmit=async e=>{e.preventDefault();const f=new FormData(e.currentTarget),file=f.get("proof_file"),views=Number(f.get("views_claimed")),button=$("#proofSubmit"),message=$("#proofMessage");if(!file||!file.size||file.size>5242880){toast("Choisis une image de 5 Mo maximum.");return}if(!["image/jpeg","image/png","image/webp"].includes(file.type)){toast("Format accepté : JPG, PNG ou WEBP.");return}if(!Number.isInteger(views)||views<0){toast("Indique un nombre de vues valide.");return}button.disabled=true;message.textContent="Envoi de la capture…";try{const safeName=file.name.replace(/[^a-z0-9._-]/gi,"_"),path=state.user.id+"/"+missionId+"/"+Date.now()+"-"+safeName;const {error:uploadError}=await state.client.storage.from("jdnexia-proofs").upload(path,file,{upsert:false,contentType:file.type});if(uploadError)throw uploadError;message.textContent="Transmission de la preuve…";const {error}=await state.client.rpc("publisher_submit_mission_proof",{p_mission_id:missionId,p_post_url:f.get("post_url")||null,p_proof_url:path,p_views_claimed:views,p_note:f.get("note")||null});if(error)throw error;$("#modal").classList.add("hidden");toast("Capture envoyée pour contrôle.");render()}catch(err){message.textContent=err.message||"Échec de l’envoi.";toast(message.textContent)}finally{button.disabled=false}}}
async function requestWithdrawal(e){
 e.preventDefault();
 const form=e.currentTarget,button=form.querySelector("#withdrawSubmit"),message=form.querySelector("#withdrawMessage"),data=new FormData(form);
 const amount=Number(data.get("amount")),method=String(data.get("method")||""),phone=String(data.get("phone")||"").trim(),holder=String(data.get("holder_name")||"").trim();
 const showError=msg=>{if(message)message.textContent=msg;toast(msg)};
 if(!Number.isInteger(amount)||amount<100){showError("Le montant minimum est de 100 FCFA et doit être un nombre entier.");return}
 if(phone.length<6){showError("Vérifie le numéro Mobile Money.");return}
 if(holder.length<2){showError("Indique le nom du titulaire tel qu’il apparaît sur le compte.");return}
 if(button){button.disabled=true;button.textContent="Envoi de la demande…"}
 if(message)message.textContent="Vérification du solde et envoi de la demande…";
 try{
  const {data:result,error}=await state.client.rpc("request_withdrawal",{p_amount:amount,p_method:method,p_phone:phone,p_holder_name:holder});
  if(error)throw error;
  if(!result)throw new Error("La demande n’a pas été confirmée par le serveur. Réessaie.");
  toast("Demande de retrait envoyée avec succès.");
  await render();
 }catch(err){
  const msg=err?.message||"Impossible d’envoyer la demande. Vérifie ta connexion puis réessaie.";
  if(message)message.textContent=msg;
  toast(msg);
 }finally{
  if(button){button.disabled=false;button.textContent="Confirmer ma demande de retrait"}
 }
}
async function renderAdmin(v,root){
 if(v==="overview"){setHead("Vue générale");const [c,p,m,w,u]=await Promise.all([query("campaigns"),query("payments"),query("proofs"),query("withdrawals"),query("profiles")]);const confirmedIds=p.filter(x=>x.status==="confirmed").map(x=>x.campaign_id);const paidCampaigns=c.filter(x=>confirmedIds.includes(x.id));const publisherSpent=paidCampaigns.reduce((n,x)=>n+Number(x.publisher_spent||0),0);const publisherReserve=paidCampaigns.reduce((n,x)=>n+Math.max(0,Number(x.publisher_envelope||0)-Number(x.publisher_spent||0)),0);root.innerHTML=`<div class="dashboard-grid">${stat("Campagnes",c.length)}${stat("Budget des campagnes payées",money(paidCampaigns.reduce((n,x)=>n+Number(x.budget||0),0)))}${stat("Rémunérations diffuseurs",money(publisherSpent))}${stat("Réserve diffuseurs restante",money(publisherReserve))}${stat("Paiements à contrôler",p.filter(x=>x.status==="submitted").length)}${stat("Preuves à contrôler",m.filter(x=>x.status==="submitted").length)}${stat("Retraits à traiter",w.filter(x=>x.status==="pending").length)}</div>${panel("Dernières campagnes",campaignTable(c.slice(0,8)))}${panel("Rappel de sécurité",`<p class="hint">Confirme uniquement les fonds réellement reçus. Ne marque jamais un retrait payé avant d'avoir effectué le transfert réel.</p>`)}`}
 else if(v==="campaigns"){setHead("Campagnes");const [rows,pays]=await Promise.all([query("campaigns"),query("payments")]);const confirmed=pays.filter(p=>p.status==="confirmed");for(const c of rows){const media=c.media_url||"";if(media){if(/^https?:/i.test(media))c.admin_media_href=media;else{const {data}=await state.client.storage.from("jdnexia-proofs").createSignedUrl(media,3600);c.admin_media_href=data?.signedUrl||""}}c.deposited=confirmed.filter(p=>p.campaign_id===c.id).reduce((n,p)=>n+Number(p.amount||0),0);c.publisher_pool=Number(c.publisher_envelope??Math.round(c.deposited*0.60))}root.innerHTML=panel("Toutes les campagnes",`<div class="table-wrap"><table><thead><tr><th>Nom</th><th>Budget prévu</th><th>Montant déposé</th><th>Diffuseurs (60%)</th><th>JDN ADMAX (40%)</th><th>Statut</th><th>Actions</th></tr></thead><tbody>${rows.map(c=>`<tr><td>${esc(c.name)}</td><td>${money(c.budget)}</td><td>${money(c.deposited)}</td><td><b>${money(c.publisher_pool)}</b></td><td>${money(Math.max(0,Number(c.deposited||0)-Number(c.publisher_pool||0)))}</td><td>${statusPill(c.status)}</td><td>${c.admin_media_href?`<a class="btn ghost btn-small" href="${esc(c.admin_media_href)}" download target="_blank" rel="noopener">Télécharger média</a> `:""}<button class="btn ghost btn-small" data-share-ad="${c.id}">Partager</button> <button class="btn ghost btn-small" data-wa-ad="${c.id}">WhatsApp</button> ${c.status==="pending_review"?`<button class="btn primary btn-small" data-approve-campaign="${c.id}">Approuver</button>`:c.status==="active"?`<button class="btn ghost btn-small" data-distribute-campaign="${c.id}">Distribuer aux diffuseurs</button>`:""}</td></tr>`).join("")}</tbody></table></div>`);const makePromo=c=>{const desc=(c.description||"").replace(/^\[FORMAT:[^\]]+\]\s*/,"").trim();return "📢 NOUVELLE PUBLICITÉ — JDN ADMAX\\n\\n"+c.name+"\\n"+desc+"\\n\\n💰 Montant réellement déposé par l’annonceur : "+money(c.deposited)+"\\n🎯 Part diffuseurs (60%) : "+money(c.publisher_pool)+"\\n🏢 Part JDN ADMAX (40%, avant frais) : "+money(Math.max(0,Number(c.deposited||0)-Number(c.publisher_pool||0)))+"\\n💵 Rémunération : 1 FCFA par vue validée + 0,50 FCFA par clic qualifié vers WhatsApp.\\n\\nDiffuseurs : connectez-vous à JDN ADMAX et consultez vos missions disponibles. Publiez la publicité et envoyez votre capture pour validation.\\n\\nJDN ADMAX.";};root.querySelectorAll("[data-wa-ad]").forEach(b=>b.onclick=()=>{const c=rows.find(x=>x.id===b.dataset.waAd);if(c)window.open("https://wa.me/?text="+encodeURIComponent(makePromo(c)),"_blank","noopener")});root.querySelectorAll("[data-share-ad]").forEach(b=>b.onclick=async()=>{const c=rows.find(x=>x.id===b.dataset.shareAd);if(!c)return;const message=makePromo(c);if(navigator.share){try{await navigator.share({title:"Nouvelle publicité JDN ADMAX",text:message,url:c.destination_url||"https://jdn-admax.netlify.app"})}catch(err){if(err?.name!=="AbortError")toast("Partage indisponible sur cet appareil.")}}else{try{await navigator.clipboard.writeText(message);toast("Message copié. Colle-le sur Facebook, Telegram ou tes autres canaux.")}catch(_){toast(message)}}});root.querySelectorAll("[data-distribute-campaign]").forEach(b=>b.onclick=async()=>{const {data,error}=await state.client.rpc("admin_distribute_campaign",{p_campaign_id:b.dataset.distributeCampaign});if(error)toast(error.message);else{toast(data+" mission(s) attribuée(s).");render()}});root.querySelectorAll("[data-approve-campaign]").forEach(b=>b.onclick=async()=>{const {error}=await state.client.rpc("admin_approve_campaign",{p_campaign_id:b.dataset.approveCampaign});if(error)toast(error.message);else{toast("Campagne approuvée et activée.");render()}})}
 else if(v==="payments"){setHead("Paiements annonceurs");const [rawRows,profiles,campaigns]=await Promise.all([query("payments"),query("profiles"),query("campaigns")]);const rows=await Promise.all(rawRows.map(async p=>{if(!p.proof_url)return p;const {data}=await state.client.storage.from("jdnexia-proofs").createSignedUrl(p.proof_url,3600);return {...p,proof_href:data?.signedUrl||""}}));root.innerHTML=panel("Paiements à vérifier",`<div class="table-wrap"><table><thead><tr><th>Annonceur</th><th>Campagne</th><th>Montant</th><th>Moyen</th><th>Référence</th><th>Reçu</th><th>Action</th></tr></thead><tbody>${rows.map(p=>`<tr><td>${esc(profiles.find(x=>x.id===p.advertiser_id)?.full_name||"Annonceur")}</td><td>${esc(campaigns.find(x=>x.id===p.campaign_id)?.name||"Campagne")}</td><td>${money(p.amount)}</td><td>${esc(p.method)}</td><td>${esc(p.transaction_reference)}</td><td>${p.proof_href?`<a href="${esc(p.proof_href)}" target="_blank" rel="noopener">Voir le reçu</a>`:"—"}</td><td>${p.status==="submitted"?`<button class="btn primary btn-small" data-confirm-payment="${p.id}">Confirmer réception</button> <button class="btn danger btn-small" data-reject-payment="${p.id}">Refuser</button>`:statusPill(p.status)}</td></tr>`).join("")}</tbody></table></div><p class="hint">Utilise Confirmer réception uniquement après vérification réelle du transfert dans le compte bénéficiaire.</p>`);root.querySelectorAll("[data-confirm-payment]").forEach(b=>b.onclick=async()=>{const ref=prompt("Référence de réception vérifiée :");if(!ref)return;const {error}=await state.client.rpc("admin_confirm_payment",{p_payment_id:b.dataset.confirmPayment,p_verified_reference:ref});if(error)toast(error.message);else{toast("Paiement confirmé et budget crédité.");render()}});root.querySelectorAll("[data-reject-payment]").forEach(b=>b.onclick=async()=>{const note=prompt("Motif du refus (au moins 3 caractères) :");if(!note||note.trim().length<3)return;const {error}=await state.client.rpc("admin_reject_payment",{p_payment_id:b.dataset.rejectPayment,p_note:note.trim()});if(error)toast(error.message);else{toast("Paiement refusé. L’annonceur peut le corriger.");render()}})}
 else if(v==="proofs"){setHead("Validation des preuves");const [rows,profiles,missions,campaigns]=await Promise.all([query("proofs"),query("profiles"),query("missions"),query("campaigns")]);const signed=await Promise.all(rows.map(async p=>{if(/^https?:/i.test(p.proof_url||""))return {...p,proof_href:p.proof_url};const {data}=await state.client.storage.from("jdnexia-proofs").createSignedUrl(p.proof_url,3600);return {...p,proof_href:data?.signedUrl||""}}));root.innerHTML=panel("Preuves à examiner",`<div class="table-wrap"><table><thead><tr><th>Diffuseur</th><th>Mission</th><th>Vues déclarées</th><th>Clics validés</th><th>Capture</th><th>Action</th></tr></thead><tbody>${signed.map(p=>`<tr><td>${esc(profiles.find(x=>x.id===p.publisher_id)?.full_name||"Diffuseur")}</td><td>${esc(campaigns.find(c=>c.id===missions.find(m=>m.id===p.mission_id)?.campaign_id)?.name||"Mission")}</td><td>${p.views_claimed}</td><td>${p.clicks_approved??0}</td><td>${p.proof_href?`<a href="${esc(p.proof_href)}" target="_blank" rel="noopener">Ouvrir ↗</a>`:"Indisponible"}</td><td>${p.status==="submitted"?`<button class="btn primary btn-small" data-review="${p.id}" data-ok="true">Valider</button> <button class="btn ghost btn-small" data-review="${p.id}" data-ok="false">Refuser</button>`:statusPill(p.status)}</td></tr>`).join("")}</tbody></table></div><p class="hint">Les captures sont privées. Une vue de statut est déclarative et doit être contrôlée par l’administration ; les clics viennent du suivi automatique JDN ADMAX.</p>`);root.querySelectorAll("[data-review]").forEach(b=>b.onclick=async()=>{const approved=b.dataset.ok==="true";const note=prompt(approved?"Note de vérification (facultatif) :":"Motif obligatoire du refus :")||"";if(!approved&&note.trim().length<3){toast("Indique un motif de refus d’au moins 3 caractères.");return}let approvedViews=0;if(approved){const declared=Number(signed.find(p=>p.id===b.dataset.review)?.views_claimed||0);const entered=prompt("Nombre de vues validées (maximum "+declared+") :",String(declared));if(entered===null)return;approvedViews=Number(entered);if(!Number.isInteger(approvedViews)||approvedViews<0||approvedViews>declared){toast("Nombre de vues invalide.");return}}const {error}=await state.client.rpc("admin_review_proof",{p_proof_id:b.dataset.review,p_approved:approved,p_note:note,p_approved_views:approvedViews});if(error)toast(error.message);else{toast("Décision enregistrée.");render()}})}
 else if(v==="missions"){setHead("Gestion des missions");const camps=await state.client.from("campaigns").select("id,name,platforms").eq("status","active");const pubs=await state.client.from("profiles").select("id,full_name").eq("role","publisher");const rows=await query("missions");root.innerHTML=panel("Attribuer une mission",`<form id="missionForm" class="form-grid"><label>Campagne<select name="campaign_id" required>${(camps.data||[]).map(c=>`<option value="${c.id}">${esc(c.name)}</option>`).join("")}</select></label><label>Diffuseur<select name="publisher_id" required>${(pubs.data||[]).map(p=>`<option value="${p.id}">${esc(p.full_name||p.id)}</option>`).join("")}</select></label><label>Plateforme<select name="platform">${[...new Set((camps.data||[]).flatMap(c=>c.platforms||[]))].map(platform=>`<option>${esc(platform)}</option>`).join("")}</select></label><label>Vues cibles (indicatif)<input name="target_views" type="number" min="1" value="100"></label><div class="wide"><button class="btn primary">Attribuer la mission</button></div></form>`) + panel("Missions existantes",missionTable(rows));$("#missionForm").onsubmit=async e=>{e.preventDefault();const f=new FormData(e.target);const {error}=await state.client.rpc("admin_assign_mission",{p_campaign_id:f.get("campaign_id"),p_publisher_id:f.get("publisher_id"),p_platform:f.get("platform"),p_target_views:Number(f.get("target_views"))});if(error)toast(error.message);else{toast("Mission attribuée.");render()}}}
 else if(v==="withdrawals"){setHead("Demandes de retrait");const [rows,profiles]=await Promise.all([query("withdrawals"),query("profiles")]);root.innerHTML=panel("Traitement manuel",`<div class="table-wrap"><table><thead><tr><th>Diffuseur</th><th>Montant</th><th>Moyen</th><th>Numéro</th><th>Nom du titulaire</th><th>Statut</th><th>Action</th></tr></thead><tbody>${rows.map(w=>`<tr><td>${esc(profiles.find(x=>x.id===w.user_id)?.full_name||"Diffuseur")}</td><td>${money(w.amount)}</td><td>${esc(w.method)}</td><td>${esc(w.phone)}</td><td>${esc(w.holder_name||"—")}</td><td>${statusPill(w.status)}</td><td>${w.status==="pending"?`<button class="btn ghost btn-small" data-process-withdrawal="${w.id}">Prendre en charge</button> <button class="btn danger btn-small" data-reject-withdrawal="${w.id}">Refuser</button>`:w.status==="processing"?`<button class="btn primary btn-small" data-paid="${w.id}">Confirmer payé</button> <button class="btn danger btn-small" data-reject-withdrawal="${w.id}">Refuser</button>`:"—"}</td></tr>`).join("")}</tbody></table></div><p class="hint">Effectue d'abord le transfert réel avant de confirmer le paiement. En cas de refus, le montant est automatiquement rendu au portefeuille du diffuseur.</p>`);root.querySelectorAll("[data-process-withdrawal]").forEach(b=>b.onclick=async()=>{b.disabled=true;const {error}=await state.client.rpc("admin_process_withdrawal",{p_withdrawal_id:b.dataset.processWithdrawal});if(error){toast(error.message);b.disabled=false}else{toast("Demande prise en charge.");render()}});root.querySelectorAll("[data-paid]").forEach(b=>b.onclick=async()=>{const ref=prompt("Saisis l’ID / la référence de la transaction Mobile Money réellement effectuée :");if(!ref)return;const {error}=await state.client.rpc("admin_complete_withdrawal",{p_withdrawal_id:b.dataset.paid,p_transfer_reference:ref});if(error)toast(error.message);else{toast("Retrait marqué payé.");render()}});root.querySelectorAll("[data-reject-withdrawal]").forEach(b=>b.onclick=async()=>{const note=prompt("Motif du refus (obligatoire) :");if(!note||note.trim().length<3)return;const {error}=await state.client.rpc("admin_reject_withdrawal",{p_withdrawal_id:b.dataset.rejectWithdrawal,p_note:note.trim()});if(error)toast(error.message);else{toast("Retrait refusé et montant remboursé au portefeuille.");render()}})}
 else if(v==="users"){
 setHead("Comptes et assistance");
 const {data:rows,error}=await state.client.rpc("admin_list_users_support");if(error)throw error;
 root.innerHTML=panel("Rechercher un utilisateur",'<label class="user-search-label">Nom, prénom, e-mail, téléphone ou identifiant<input id="adminUserSearch" type="search" placeholder="Ex. Jadney, hervy@email.com, 06..."></label><div id="adminUserResults"></div><p class="hint">Les mots de passe ne sont jamais consultables. Utilise la réinitialisation sécurisée pour aider le titulaire.</p>');
 const target=$("#adminUserResults"),search=$("#adminUserSearch");
 const drawUsers=term=>{const q=(term||"").trim().toLowerCase(),filtered=(rows||[]).filter(u=>[u.full_name,u.email,u.phone,u.city,u.id,u.role].some(v=>String(v||"").toLowerCase().includes(q)));
 let html='<div class="table-wrap"><table><thead><tr><th>Nom complet</th><th>E-mail</th><th>Téléphone</th><th>Rôle</th><th>État</th><th>Actions</th></tr></thead><tbody>';
 filtered.forEach(u=>{html+='<tr><td>'+esc(u.full_name||"—")+'</td><td>'+esc(u.email||"—")+'</td><td>'+esc(u.phone||"—")+'</td><td>'+esc(u.role||"—")+'</td><td>'+(u.is_suspended?"Suspendu":"Actif")+'</td><td><button class="btn ghost btn-small" data-user-details="'+u.id+'">Voir</button> ';
 if(u.role==="admin")html+='Protégé';else html+='<button class="btn primary btn-small" data-recovery-code="'+u.id+'">Générer un code</button> <button class="btn ghost btn-small" data-suspend-user="'+u.id+'" data-suspended="'+(u.is_suspended?"true":"false")+'">'+(u.is_suspended?"Réactiver":"Suspendre")+'</button> <button class="btn danger btn-small" data-delete-user="'+u.id+'" data-user-name="'+esc(u.full_name||u.email||u.id)+'">Supprimer</button>';html+='</td></tr>'});
 target.innerHTML=filtered.length?html+'</tbody></table></div>':'<div class="empty">Aucun utilisateur correspondant.</div>';};
 drawUsers("");search.oninput=()=>drawUsers(search.value);
 target.addEventListener("click",async e=>{
  const detail=e.target.closest("[data-user-details]");
  if(detail){const u=(rows||[]).find(x=>x.id===detail.dataset.userDetails);if(!u)return;const {data:w,error}=await state.client.from("wallets").select("available_balance,pending_balance").eq("user_id",u.id).maybeSingle();if(error){toast(error.message);return}
   const info=[["Nom complet",u.full_name],["E-mail",u.email],["Téléphone / WhatsApp",u.phone],["Ville / quartier",u.city],["Centres d'intérêt",(u.interests||[]).join(", ")],["Rôle",u.role],["Identifiant du compte",u.id],["Code de parrainage",u.referral_code],["Compte créé le",u.created_at?new Date(u.created_at).toLocaleString("fr-FR"):"—"],["Dernière connexion",u.last_sign_in_at?new Date(u.last_sign_in_at).toLocaleString("fr-FR"):"—"],["État",u.is_suspended?"Suspendu":"Actif"],["Motif de suspension",u.suspension_reason],["Solde disponible",money(w?.available_balance)],["Solde en attente",money(w?.pending_balance)]];
   let details='<h3>Fiche utilisateur</h3><div class="user-detail-grid">';
   info.forEach(pair=>{details+='<div><small>'+esc(pair[0])+'</small><b>'+esc(pair[1]??"—")+'</b></div>'});
   $("#modalContent").innerHTML=details+'</div><p class="hint">Le mot de passe est protégé et ne peut pas être affiché. Utilise la réinitialisation sécurisée.</p>';$("#modal").classList.remove("hidden");
  }
  const recovery=e.target.closest("[data-recovery-code]");if(recovery){if(!confirm("Générer un code valable 30 minutes pour ce compte ?"))return;recovery.disabled=true;try{const {data:{session},error:sessionError}=await state.client.auth.getSession();if(sessionError)throw sessionError;if(!session?.access_token)throw new Error("Session expirée. Déconnecte-toi puis reconnecte-toi à ton compte administrateur.");const {data,error}=await state.client.functions.invoke("admin-create-recovery-code",{headers:{Authorization:"Bearer "+session.access_token},body:{user_id:recovery.dataset.recoveryCode}});if(error){let detail=error.message||"Erreur lors de la génération du code.";try{const responseBody=await error.context?.clone().json();if(responseBody?.error)detail=responseBody.error;else if(responseBody?.message)detail=responseBody.message;}catch(_){}throw new Error(detail)}if(data?.error)throw new Error(data.error);if(!data?.code||!/^[A-Z0-9]{12}$/.test(data.code))throw new Error("Le serveur a créé ou tenté de créer le code, mais n’a pas renvoyé le code secret. Redéploie la fonction admin-create-recovery-code depuis la dernière version GitHub, puis réessaie. N’utilise pas ce code incomplet.");const code=data.code;$("#modalContent").innerHTML='<h3>Code de récupération</h3><p>Transmets ce code au titulaire après vérification de son identité.</p><div class="recovery-code" id="recoveryCodeValue">'+esc(code)+'</div><p><b>Expiration :</b> '+new Date(data.expires_at).toLocaleString("fr-FR")+'</p><button class="btn primary" id="copyRecoveryCode">Copier le code</button><p class="hint">Le code ne sera plus affiché après fermeture. Usage unique, valable 30 minutes.</p>';const recoveryModal=$("#modal"),recoveryContent=$("#modalContent");if(recoveryModal&&recoveryContent){recoveryModal.classList.remove("hidden");recoveryModal.setAttribute("aria-live","polite");}else{prompt("CODE DE RÉCUPÉRATION — copie ce code (valable 30 minutes)",code);}const copyButton=$("#copyRecoveryCode");if(copyButton)copyButton.onclick=async()=>{try{if(navigator.clipboard?.writeText)await navigator.clipboard.writeText(code);else{const field=document.createElement("textarea");field.value=code;document.body.appendChild(field);field.select();document.execCommand("copy");field.remove()}toast("Code copié.");}catch(_){toast("Sélectionne le code affiché pour le copier manuellement.");}};}catch(err){const message=err.message||"Impossible de générer le code.";const box=$("#modalContent"),modal=$("#modal");if(box&&modal){box.innerHTML='<h3>Échec de génération</h3><p>'+esc(message)+'</p><p class="hint">Vérifie la fonction Edge et la table des codes dans Supabase.</p><button class="btn primary" id="closeRecoveryError">Fermer</button>';modal.classList.remove("hidden");$("#closeRecoveryError").onclick=()=>modal.classList.add("hidden");}else{alert(message);}}finally{recovery.disabled=false}}
  const b=e.target.closest("[data-suspend-user]");if(b){const suspended=b.dataset.suspended==="true",reason=suspended?"":(prompt("Motif de suspension :")||"Contrôle de sécurité");const {error}=await state.client.from("profiles").update({is_suspended:!suspended,suspension_reason:reason}).eq("id",b.dataset.suspendUser).neq("role","admin");if(error)toast(error.message);else{toast(suspended?"Compte réactivé.":"Compte suspendu.");render()}}
  const d=e.target.closest("[data-delete-user]");if(d){if(!confirm("SUPPRESSION DÉFINITIVE\n\nSupprimer le compte de "+(d.dataset.userName||d.dataset.deleteUser)+" ? Cette action ne peut pas être annulée."))return;const {data,error}=await state.client.functions.invoke("admin-delete-user",{body:{user_id:d.dataset.deleteUser}});if(error||data?.error)toast(data?.error||error.message);else{toast("Compte supprimé définitivement.");render()}}
 });
}
else if(v==="ledger"){setHead("Journal financier");const rows=await query("ledger_entries");root.innerHTML=panel("Toutes les opérations",ledgerTable(rows))}
}
$("#authForm").onsubmit=async e=>{e.preventDefault();if(!state.client){toast("Supabase n'est pas configuré.");return}const email=$("#authEmail").value.trim(),password=$("#authPassword").value;$("#authMessage").textContent=state.authMode==="login"?"Connexion en cours…":"Création du compte…";$("#authSubmit").disabled=true;try{if(state.authMode==="login"){const {data,error}=await state.client.auth.signInWithPassword({email,password});if(error)throw error;if(data.user){await loadUser(data.user);if(!state.profile)throw new Error("Connexion effectuée, mais le profil utilisateur est introuvable. Contacte l'assistance.");}}else{const {data,error}=await state.client.auth.signUp({email,password,options:{data:{full_name:$("#authName").value.trim(),phone:$("#authPhone").value.trim(),city:$("#authCity").value.trim(),interests:$("#authInterests").value.split(",").map(x=>x.trim().toLowerCase()).filter(Boolean),referral_code:$("#authReferral").value.trim().toUpperCase(),requested_role:$("#authRole").value}}});if(error)throw error;if(data.session&&data.user){$("#authMessage").textContent="Compte créé. Ouverture de votre espace…";await loadUser(data.user)}else{$("#authMessage").textContent="Compte créé. Vérifie ta boîte e-mail et clique sur le lien de confirmation avant de te connecter. Si tu ne reçois rien, contacte l'assistance.";}}}catch(err){let msg=err.message||"Une erreur est survenue.";if(/invalid login credentials/i.test(msg))msg="E-mail ou mot de passe incorrect. Vérifie l'adresse utilisée lors de l'inscription.";if(/email not confirmed/i.test(msg))msg="Ton e-mail n'est pas encore confirmé. Ouvre le message de confirmation envoyé par Supabase.";if(/user not found/i.test(msg))msg="Aucun compte ne correspond à cette adresse e-mail.";$("#authMessage").textContent=msg;}finally{$("#authSubmit").disabled=false}};
$("#forgotPasswordBtn").onclick=async()=>{const email=$("#authEmail").value.trim();if(!email){$("#authMessage").textContent="Saisis d'abord l'adresse e-mail de ton compte.";$("#authEmail").focus();return}const b=$("#forgotPasswordBtn");b.disabled=true;$("#authMessage").textContent="Envoi du lien de réinitialisation…";try{const {error}=await state.client.auth.resetPasswordForEmail(email,{redirectTo:location.origin+location.pathname});if(error)throw error;$("#authMessage").textContent="Si un compte existe avec cette adresse, un lien de réinitialisation vient d'être envoyé. Vérifie aussi les courriers indésirables."}catch(err){$("#authMessage").textContent=err.message||"Impossible d'envoyer le lien. Contacte l'assistance."}finally{b.disabled=false}};
$("#recoverByCodeBtn").onclick=showCodeRecovery;
function showCodeRecovery(){
 $("#authTitle").textContent="Récupérer mon compte";
 $("#authDesc").textContent="Saisis le code reçu auprès de l’assistance JDN ADMAX, puis choisis un nouveau mot de passe.";
 const form=$("#authForm");
 form.noValidate=true;
 form.innerHTML='<label>Code reçu sur WhatsApp<input id="recoveryCode" type="text" maxlength="12" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" placeholder="12 caractères" required></label><label>Nouveau mot de passe<input id="recoveryPassword" type="password" minlength="10" maxlength="72" autocomplete="new-password" required></label><label>Confirmer le nouveau mot de passe<input id="recoveryPasswordConfirm" type="password" minlength="10" maxlength="72" autocomplete="new-password" required></label><button class="btn primary full" id="redeemRecoveryBtn" type="submit">Réinitialiser mon mot de passe</button>';
 $("#forgotPasswordBtn").classList.add("hidden");
 $("#recoverByCodeBtn").classList.add("hidden");
 $("#authSwitch").classList.add("hidden");
 $("#authMessage").setAttribute("role","status");
 $("#authMessage").setAttribute("aria-live","polite");
 $("#authMessage").textContent="Le code est valable 30 minutes et ne peut être utilisé qu’une seule fois.";
 const codeInput=$("#recoveryCode"),passwordInput=$("#recoveryPassword"),confirmInput=$("#recoveryPasswordConfirm");
 codeInput.addEventListener("input",()=>{codeInput.value=codeInput.value.toUpperCase().replace(/\s+/g,"").slice(0,12)});
 form.onsubmit=async e=>{
  e.preventDefault();
  const code=codeInput.value.trim().toUpperCase().replace(/\s+/g,"");
  const password=passwordInput.value;
  const confirmPassword=confirmInput.value;
  const message=$("#authMessage");
  const button=$("#redeemRecoveryBtn");
  if(!/^[A-HJ-NP-Z2-9]{12}$/.test(code)){message.textContent="Saisis les 12 caractères du code reçu auprès de l’assistance.";codeInput.focus();return}
  if(password.length<10||password.length>72){message.textContent="Le mot de passe doit contenir entre 10 et 72 caractères.";passwordInput.focus();return}
  if(password!==confirmPassword){message.textContent="Les deux mots de passe ne correspondent pas.";confirmInput.focus();return}
  if(!state.client){message.textContent="Service indisponible. Recharge la page puis réessaie.";return}
  button.disabled=true;
  button.textContent="Vérification en cours…";
  message.textContent="Vérification du code et réinitialisation du mot de passe…";
  try{
   const {data,error}=await state.client.functions.invoke("redeem-recovery-code",{body:{code,password}});
   if(error){
    let detail=error.message||"Erreur lors de la vérification.";
    try{const body=error.context&&await error.context.json();if(body?.error)detail=body.error}catch(_){}
    throw new Error(detail);
   }
   if(data?.error||data?.success!==true)throw new Error(data?.error||"Le serveur n’a pas confirmé la réinitialisation.");
   $("#authTitle").textContent="Mot de passe modifié";
   $("#authDesc").textContent="Ton compte est prêt. Connecte-toi avec ton e-mail et ton nouveau mot de passe.";
   form.innerHTML='<button class="btn primary full" type="button" id="returnLogin">Retour à la connexion</button>';
   $("#returnLogin").onclick=()=>location.reload();
   message.textContent=data.message||"Mot de passe modifié. Tu peux maintenant te connecter.";
  }catch(err){
   message.textContent=err.message||"Impossible de réinitialiser le mot de passe. Contacte l’assistance.";
   button.disabled=false;
   button.textContent="Réinitialiser mon mot de passe";
  }
 };
}


$("#loginBtn").onclick=()=>showAuth("login");$("#registerBtn").onclick=()=>showAuth("register");$("#heroRegister").onclick=()=>showAuth("register");const supportButton=$("#supportFloat");if(supportButton)supportButton.onclick=()=>{const message="Bonjour JDN ADMAX, j’ai besoin d’aide concernant la plateforme.";window.open("https://wa.me/242056249704?text="+encodeURIComponent(message),"_blank","noopener")};
$("#authSwitch").onclick=()=>showAuth(state.authMode==="login"?"register":"login");$("#backPublic").onclick=showPublic;
async function logout(){if(!state.user)return;if(!window.confirm("Voulez-vous vraiment vous déconnecter de JDN ADMAX ?"))return;if(state.notificationChannel){await state.client.removeChannel(state.notificationChannel);state.notificationChannel=null}if(state.client){const {error}=await state.client.auth.signOut();if(error){toast("Déconnexion impossible : "+error.message);return}}state.user=null;state.profile=null;showPublic()}$("#logoutBtn").onclick=logout;$("#mobileLogout").onclick=logout;
$("#modalClose").onclick=()=>$("#modal").classList.add("hidden");$("#modal").onclick=e=>{if(e.target.id==="modal")$("#modal").classList.add("hidden")};
init();