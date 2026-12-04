const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"Content-Type","Access-Control-Allow-Methods":"POST, OPTIONS"};
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json",...cors}});
export async function onRequest({request,env}){
 if(request.method==="OPTIONS")return new Response(null,{headers:cors});
 if(request.method!=="POST")return json({error:"Method not allowed"},405);
 if(!env.DB)return json({error:"D1 database binding DB is missing."},503);
 if(!env.RAZORPAY_KEY_ID||!env.RAZORPAY_KEY_SECRET)return json({error:"Razorpay server credentials are not configured in Cloudflare Pages environment variables."},503);
 try{
  const body=await request.json(),orderId=String(body.orderId||"").trim();
  if(!orderId)return json({error:"Order reference is required."},400);
  const order=await env.DB.prepare("SELECT id,total_amount,payment_status,razorpay_order_id FROM orders WHERE id=?").bind(orderId).first();
  if(!order)return json({error:"Order not found."},404);
  if(order.payment_status==="PAID")return json({error:"This order has already been paid."},409);
  const amount=Math.round(Number(order.total_amount)*100);
  if(!Number.isSafeInteger(amount)||amount<100)return json({error:"Order amount must be at least ₹1."},400);
  const auth=btoa(env.RAZORPAY_KEY_ID+":"+env.RAZORPAY_KEY_SECRET);
  const response=await fetch("https://api.razorpay.com/v1/orders",{method:"POST",headers:{"Authorization":"Basic "+auth,"Content-Type":"application/json"},body:JSON.stringify({amount,currency:"INR",receipt:order.id,notes:{reya_order_id:order.id}})});
  const result=await response.json();
  if(!response.ok)return json({error:result.error?.description||"Razorpay could not create the payment order."},response.status===401?401:502);
  await env.DB.prepare("UPDATE orders SET razorpay_order_id=?,updated_at=datetime('now') WHERE id=?").bind(result.id,order.id).run();
  return json({key_id:env.RAZORPAY_KEY_ID,order_id:result.id,amount:result.amount,currency:result.currency,receipt:order.id});
 }catch(e){return json({error:e.message||"Unable to create payment order."},500)}
}
