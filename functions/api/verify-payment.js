const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"Content-Type","Access-Control-Allow-Methods":"POST, OPTIONS"};
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json",...cors}});
function toHex(bytes){return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("");}
function safeEqual(a,b){if(typeof a!=="string"||typeof b!=="string"||a.length!==b.length)return false;let diff=0;for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);return diff===0;}
export async function onRequest({request,env}){
 if(request.method==="OPTIONS")return new Response(null,{headers:cors});
 if(request.method!=="POST")return json({error:"Method not allowed"},405);
 if(!env.DB)return json({error:"D1 database binding DB is missing."},503);
 if(!env.RAZORPAY_KEY_SECRET)return json({error:"Razorpay server secret is not configured."},503);
 try{
  const body=await request.json();
  const orderId=String(body.orderId||"").trim(),paymentId=String(body.razorpay_payment_id||"").trim(),razorpayOrderId=String(body.razorpay_order_id||"").trim(),signature=String(body.razorpay_signature||"").trim();
  if(!orderId||!paymentId||!razorpayOrderId||!signature)return json({error:"Missing payment verification fields."},400);
  const order=await env.DB.prepare("SELECT id,payment_status,razorpay_order_id FROM orders WHERE id=?").bind(orderId).first();
  if(!order)return json({error:"Order not found."},404);
  if(order.payment_status==="PAID")return json({ok:true,orderId,status:"PAID",message:"Payment was already verified."});
  if(!order.razorpay_order_id||order.razorpay_order_id!==razorpayOrderId)return json({error:"Razorpay order does not match this REYA order."},400);
  const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(env.RAZORPAY_KEY_SECRET),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  const digest=await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(razorpayOrderId+"|"+paymentId));
  if(!safeEqual(toHex(digest),signature.toLowerCase()))return json({error:"Payment signature verification failed. Order remains unpaid."},400);
  const result=await env.DB.prepare("UPDATE orders SET payment_status='PAID',status='PAID',razorpay_payment_id=?,updated_at=datetime('now') WHERE id=? AND razorpay_order_id=? AND payment_status!='PAID'").bind(paymentId,orderId,razorpayOrderId).run();
  if(!result.meta?.changes){
   const latest=await env.DB.prepare("SELECT payment_status FROM orders WHERE id=?").bind(orderId).first();
   if(latest?.payment_status!=="PAID")return json({error:"Could not update payment status. Please contact REYA with your payment ID."},500);
  }
  return json({ok:true,orderId,status:"PAID",paymentId,message:"Payment verified. Your REYA order is confirmed."});
 }catch(e){return json({error:e.message||"Payment verification failed."},500)}
}
