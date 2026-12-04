const cors = {"Access-Control-Allow-Origin":"*", "Access-Control-Allow-Headers":"Content-Type, Authorization", "Access-Control-Allow-Methods":"POST, OPTIONS"};
const json = (data, status=200) => new Response(JSON.stringify(data), {status, headers:{"Content-Type":"application/json", ...cors}});
const schema = `CREATE TABLE IF NOT EXISTS orders (
 id TEXT PRIMARY KEY, status TEXT NOT NULL DEFAULT 'PENDING_PAYMENT',
 payment_status TEXT NOT NULL DEFAULT 'UNPAID',
 customer_name TEXT NOT NULL, mobile TEXT NOT NULL,
 state TEXT NOT NULL, district TEXT NOT NULL, city TEXT NOT NULL,
 village TEXT NOT NULL, door TEXT NOT NULL, pin TEXT NOT NULL,
 product_name TEXT NOT NULL, size TEXT NOT NULL, colour TEXT NOT NULL,
 quantity INTEGER NOT NULL, unit_price INTEGER NOT NULL, total_amount INTEGER NOT NULL,
 image TEXT, razorpay_order_id TEXT, razorpay_payment_id TEXT,
 created_at TEXT NOT NULL DEFAULT (datetime('now')),
 updated_at TEXT NOT NULL DEFAULT (datetime('now'))
)`;
async function init(db){
 await db.prepare(schema).run();
 for (const column of ["razorpay_order_id TEXT","razorpay_payment_id TEXT"]) {
  try { await db.prepare("ALTER TABLE orders ADD COLUMN "+column).run(); } catch(e) { /* Column already exists. */ }
 }
}
function clean(v,n=120){return String(v??"").trim().slice(0,n)}
export async function onRequest({request,env}) {
 if(request.method==="OPTIONS") return new Response(null,{headers:cors});
 if(request.method!=="POST") return json({error:"Method not allowed"},405);
 if(!env.DB) return json({error:"D1 database binding DB is missing. Check Cloudflare Pages settings."},503);
 try {
  const body=await request.json();
  await init(env.DB);
  if(body.action==="create"){
   const p=body.product||{}, a=body.address||{};
   const name=clean(a.fullName,100), mobile=clean(a.mobile,10), pin=clean(a.pin,6);
   const product=clean(p.name,120), size=clean(p.size,8), colour=clean(p.colour,24);
   const qty=Number(p.qty), price=Number(p.price);
   const catalogPrices={
    "Classic Oversized Tee":349,"Essential Regular Tee":349,"Premium Print Tee":349,"Streetwear Oversized":349,
    "Lightning Patch Oversized Tee":349,"Celestial Aura Oversized Tee":499,"Divine Shadow Oversized Tee":499,
    "Volt Legacy Oversized Tee":349,"Porshe edition":499
   };
   const trustedPrice=catalogPrices[product];
   if(!Number.isInteger(trustedPrice)||price!==trustedPrice) return json({error:"Product price could not be verified. Please refresh the product page and try again."},400);
   if(!name||!/^[6-9]\d{9}$/.test(mobile)||!/^[0-9]{6}$/.test(pin)) return json({error:"Please enter valid customer name, mobile number and PIN code."},400);
   if(!product||!size||!colour||!Number.isInteger(qty)||qty<1||qty>10||!Number.isInteger(price)||price<1||price>100000) return json({error:"Invalid product or quantity details."},400);
   const fields=["state","district","city","village","door"];
   const address={}; for(const k of fields){address[k]=clean(a[k],100);if(!address[k])return json({error:"Please complete all delivery address fields."},400)}
   const id="RY"+Date.now().toString(36).toUpperCase()+crypto.randomUUID().slice(0,6).toUpperCase();
   await env.DB.prepare(`INSERT INTO orders (id,status,payment_status,customer_name,mobile,state,district,city,village,door,pin,product_name,size,colour,quantity,unit_price,total_amount,image) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .bind(id,"PENDING_PAYMENT","UNPAID",name,mobile,address.state,address.district,address.city,address.village,address.door,pin,product,size,colour,qty,price,price*qty,clean(p.image,500)).run();
   return json({ok:true,orderId:id,status:"PENDING_PAYMENT",message:"Delivery details saved. Complete payment to confirm your order."},201);
  }
  const auth=request.headers.get("Authorization")||"";
  if(!env.ADMIN_PASSWORD||auth!=="Bearer "+env.ADMIN_PASSWORD) return json({error:"Admin authentication required."},401);
  if(body.action==="sales"){
   const totals=await env.DB.prepare("SELECT COUNT(*) AS total_orders, SUM(CASE WHEN payment_status='PAID' THEN 1 ELSE 0 END) AS paid_orders, COALESCE(SUM(CASE WHEN payment_status='PAID' THEN total_amount ELSE 0 END),0) AS revenue, COALESCE(SUM(CASE WHEN payment_status!='PAID' THEN 1 ELSE 0 END),0) AS unpaid_orders, COALESCE(SUM(CASE WHEN payment_status!='PAID' THEN total_amount ELSE 0 END),0) AS unpaid_value, COALESCE(SUM(CASE WHEN payment_status='PAID' AND strftime('%Y-%m',created_at)=strftime('%Y-%m','now') THEN total_amount ELSE 0 END),0) AS month_revenue FROM orders").first();
   const best=await env.DB.prepare("SELECT product_name,SUM(quantity) AS units_sold,SUM(total_amount) AS revenue FROM orders WHERE payment_status='PAID' GROUP BY product_name ORDER BY units_sold DESC LIMIT 10").all();
   return json({ok:true,...totals,best_sellers:best.results||[]});
  }
  if(body.action==="list"){
   const result=await env.DB.prepare("SELECT * FROM orders ORDER BY created_at DESC LIMIT 200").all();
   return json({ok:true,orders:result.results||[]});
  }
  if(body.action==="update"){
   const id=clean(body.id,80), status=clean(body.status,30);
   const allowed=["PENDING_PAYMENT","PAID","PROCESSING","SHIPPED","DELIVERED","CANCELLED"];
   if(!id||!allowed.includes(status)) return json({error:"Invalid order or status."},400);
   if(status==="PAID") return json({error:"PAID status can only be set after Razorpay payment verification."},403);
   const existing=await env.DB.prepare("SELECT payment_status FROM orders WHERE id=?").bind(id).first(); if(!existing) return json({error:"Order not found."},404); if(["PROCESSING","SHIPPED","DELIVERED"].includes(status) && existing.payment_status!=="PAID") return json({error:"Payment is not verified. This order cannot move to fulfilment yet."},403); const result=await env.DB.prepare("UPDATE orders SET status=?, updated_at=datetime('now') WHERE id=?").bind(status,id).run();
   if(!result.meta?.changes) return json({error:"Order not found."},404);
   return json({ok:true,message:"Order status updated."});
  }
  return json({error:"Unknown action."},400);
 } catch(e){return json({error:e.message||"Server error"},500)}
}
