import {createClient} from '@supabase/supabase-js';
import Stripe from 'stripe';
const env=process.env;
const json=(x,status=200)=>new Response(JSON.stringify(x),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
export default async (req)=>{
const action=new URL(req.url).searchParams.get('action');
if(action==='config') return json({url:env.SUPABASE_URL||'',key:env.SUPABASE_ANON_KEY||'',enabled:env.SALES_ENABLED==='true'});
try{
const db=createClient(env.SUPABASE_URL,env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false}});
if(req.method!=='POST')return json({},405);
if(action==='fulfill'){
const token=req.headers.get('authorization')?.replace(/^Bearer /,''); const {data:{user}}=await db.auth.getUser(token); if(!user)return json({},401); const {data:a}=await db.from('admins').select('id').eq('id',user.id).maybeSingle();if(!a)return json({},403);const {id}=await req.json();const {error}=await db.from('orders').update({status:'shipped'}).eq('id',id).eq('status','paid');if(error)throw error;return json({ok:true});}
const stripe=new Stripe(env.STRIPE_SECRET_KEY);
if(action==='webhook'){
const event=stripe.webhooks.constructEvent(await req.text(),req.headers.get('stripe-signature'),env.STRIPE_WEBHOOK_SECRET);const s=event.data.object;const id=s.metadata?.order_id;if(!id)return json({ok:true});
if(event.type==='checkout.session.expired'){const {error}=await db.rpc('release_order',{oid:id});if(error)throw error;}
if(event.type==='checkout.session.completed'&&s.payment_status==='paid'){const {error}=await db.from('orders').update({status:'paid',stripe_id:s.id,customer:{details:s.customer_details,shipping:s.collected_information?.shipping_details||s.shipping_details}}).eq('id',id).eq('status','reserved');if(error)throw error;}return json({ok:true});}
if(action!=='checkout'||env.SALES_ENABLED!=='true')return json({error:'Sales not enabled'},403);
const {cart,lang}=await req.json();if(!Array.isArray(cart)||cart.some(x=>!Number.isInteger(x.qty)||x.qty<1||x.qty>20))return json({error:'Invalid cart'},400);
const {data:o,error}=await db.rpc('reserve_cart',{cart});if(error)return json({error:'Stock unavailable or invalid cart'},409);
let s;try{s=await stripe.checkout.sessions.create({mode:'payment',payment_method_types:['card'],locale:lang==='en'?'en':'fr',line_items:o.items.map(x=>({quantity:x.qty,price_data:{currency:'cad',unit_amount:x.price,product_data:{name:x.name}}})),metadata:{order_id:o.id},shipping_address_collection:{allowed_countries:['CA']},shipping_options:[{shipping_rate_data:{type:'fixed_amount',fixed_amount:{amount:Number(env.SHIPPING_CENTS||0),currency:'cad'},display_name:'Canada'}}],automatic_tax:{enabled:env.STRIPE_TAX==='true'},expires_at:Math.floor(Date.now()/1000)+1800,success_url:env.SITE_URL+'/?payment=success',cancel_url:env.SITE_URL+'/?payment=cancel'},{idempotencyKey:o.id});}catch(e){console.error(e);return json({error:'Checkout unavailable; contact store if stock remains reserved'},503);}
await db.from('orders').update({stripe_id:s.id}).eq('id',o.id);return json({url:s.url});
}catch(e){console.error(e);return json({error:'Service unavailable'},500);}};
