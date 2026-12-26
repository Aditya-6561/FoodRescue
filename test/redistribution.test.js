const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const db = require('../database/database');
const app = require('../backend/server');
test('API: roles, split allocation, reservations, rejection, deadline protection, completion and analytics', async () => {
  const demoPassword = randomBytes(18).toString('hex');
  process.env.FOODRESCUE_DEMO_PASSWORD = demoPassword;
  db.initDatabase(':memory:');
  const server=app.listen(0);
  const url='http://127.0.0.1:'+server.address().port;
  const client=()=>{let cookie='';return async(path,method='GET',body)=>{
    const response=await fetch(url+'/api'+path,{method,headers:{'content-type':'application/json',cookie},body:body===undefined?undefined:JSON.stringify(body)});
    if(response.headers.get('set-cookie'))cookie=response.headers.get('set-cookie').split(';')[0];
    const json=await response.json();
    return {status:response.status,...json};
  };};
  const staff=client(),centreA=client(),centreB=client(),collector=client(),admin=client();
  async function signUp(c,email,role,ids={}){
    const body={name:'Test User',email,password:demoPassword,role,...ids};
    assert.equal((await c('/auth/register','POST',body)).status,201);
    assert.equal((await c('/auth/login','POST',body)).status,200);
  }
  try {
    assert.equal((await staff('/donations')).status,401);
    for (const [c,email,password,role,assignment] of [
      [staff,'canteen@foodrescue.local',demoPassword,'canteen_staff',{canteen_id:1}],
      [centreA,'centre@foodrescue.local',demoPassword,'centre',{centre_id:1}],
      [centreB,'centre2@foodrescue.local',demoPassword,'centre',{centre_id:2}],
      [client(),'centre3@foodrescue.local',demoPassword,'centre',{centre_id:3}],
      [collector,'collection@foodrescue.local',demoPassword,'collection_staff',{}],
      [admin,'admin@foodwaste.local',demoPassword,'admin',{}],
    ]) {
      const login=await c('/auth/login','POST',{email,password});
      assert.equal(login.status,200, email);
      assert.equal(login.data.role, role);
      const me=await c('/auth/me');
      assert.equal(me.status,200);
      assert.equal(me.data.role,role);
      for (const [key,value] of Object.entries(assignment)) assert.equal(me.data[key],value);
    }
    await signUp(client(),'staff@test.example','canteen_staff',{canteen_id:1});
    const timing={prepared_at:new Date(Date.now()-60000).toISOString(),expires_at:new Date(Date.now()+3600000).toISOString()};
    const bad=await staff('/surplus','POST',{food_name:'Rice',weight:75,canteen_id:1,...timing,expires_at:timing.prepared_at});
    assert.equal(bad.status,400);
    const created=await staff('/surplus','POST',{food_name:'Rice',weight:75,canteen_id:1,...timing});
    assert.equal(created.status,201,JSON.stringify(created));
    assert.deepEqual(created.data.donations.map(d=>d.allocated_meals),[200,100]);
    const [a,b]=created.data.donations;
    assert.equal((await staff('/centres')).data.items[0].free_capacity,0);
    assert.equal((await centreB('/donations/'+a.donation_id+'/respond','PUT',{response:'accept'})).status,403);
    assert.equal((await centreA('/centres/1','PUT',{capacity:199})).status,409);
    const reject=await centreA('/donations/'+a.donation_id+'/respond','PUT',{response:'reject'});
    assert.equal(reject.status,200);
    assert.equal(reject.data.next_donation.allocated_meals,120);
    assert.equal((await centreB('/donations/'+b.donation_id+'/respond','PUT',{response:'accept'})).status,200);
    assert.equal((await collector('/donations/'+b.donation_id+'/pickup','PUT',{pickup_status:'Completed'})).status,409);
    for (const pickup_status of ['Scheduled','Collected','Completed']) assert.equal((await collector('/donations/'+b.donation_id+'/pickup','PUT',{pickup_status})).status,200);
    const impact=await admin('/admin/impact');
    assert.equal(impact.status,200);
    assert.equal(impact.data.delivered_meals,100);
    assert.equal(impact.data.rescued_kg,25);
    assert.equal((await staff('/admin/impact')).status,403);
    const fresh=await staff('/surplus','POST',{food_name:'Dal',weight:5,canteen_id:1,...timing});
    assert.equal(fresh.status,201);
    db.getDb().prepare('UPDATE surplus_food SET expires_at=? WHERE food_id=?').run(new Date(Date.now()-1000).toISOString(),fresh.data.surplus.food_id);
    assert.equal((await centreA('/donations/'+fresh.data.donation.donation_id+'/respond','PUT',{response:'accept'})).status,409);
    const html=await fetch(url+'/');assert.ok((await html.text()).includes('FoodRescue'));
  } finally { await new Promise(resolve=>server.close(resolve)); db.closeDatabase(); delete process.env.FOODRESCUE_DEMO_PASSWORD; }
});
