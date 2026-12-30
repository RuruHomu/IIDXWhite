'use strict';
// Human-read fields from the six IIDX 34 screenshots. This verifies decisions,
// not image recognition. Screenshots and media never enter this test package.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {disposable}=require('./lab.cjs');
const {settings,judge,initialize,observe,complete,segmentId}=require('../../player.cjs');
const base={level:12,chart:'SPA',side:'1P',key:'123-SPA',ok:true,sure:true,prev:1,lamp:2,
  prevScore:2997,score:2998,prevDj:'AAA',dj:'AAA',notes:1683,segment:'capture:001:SP-1P'};
const samples=[
 ['Double Dribble','SPA',12,1683,2,2,'AA','AAA',2949,2998,14,8,'升分'],
 ['True Blue','SPA',12,1898,1,3,'B','AA',2493,3068,49,4,'升灯'],
 ['Do it!! Do it!!','SPL',12,1317,-4,1,'A','A',1894,1961,61,33,'升灯'],
 ['雷霆の如し','DPA',11,1488,2,2,'AA','AAA',2469,2729,9,8,'升分'],
 ['One More Lovely','DPA',12,1557,1,2,'AA','AA',2678,2575,23,21,'升灯'],
 ['Flashes','DPA',12,2090,1,1,'AA','A',3426,2977,32,70,'']
];
function history(r,prior) {
  const state={rows:[],history:{},pending:[],done:{}};
  if(prior)state.rows.push({...r,score:r.prevScore,lamp:r.prev,segment:'previous',out:'独立测试旧成片.mp4'});
  initialize(state);return state;
}

test('Q07 六图逐字段人工读数，首条与已有成片的四种追加组合',()=>{
  for(const [title,chart,level,notes,prev,lamp,prevDj,dj,prevScore,score,prevBp,bp,cause] of samples) {
    const r={...base,title,key:title+'-'+chart,chart,side:chart.startsWith('SP')?'2P':'1P',
      level,notes,prev,lamp,prevDj,dj,prevScore,score,prevBp,bp};
    for(const upgrade of [true,false])for(const record of [true,false])for(const prior of [true,false]) {
      const p=settings({mode:chart.slice(0,2),side:'2P',upgrade,record});
      const result=judge(r,history(r,prior),p);
      const expected=!!cause&&(!prior||(cause==='升灯' ? upgrade :record));
      assert.equal(!result.reason,expected,JSON.stringify({title,upgrade,record,prior,result}));
      if(prior&&expected)assert.deepEqual(result.changes,[cause]);
    }
  }
});

test('Q08 组合枚举，六档灯色、四档评分、SP 两侧、DP、非连续等级、未知项、FC 和追加开关',t=>{
  let count=0;
  const floor=[-4,-3,-2,1,2,3],groups=[['SP','1P'],['SP','2P'],['DP','2P']];
  const thresholds={'':['','B','A','AA','AAA'],A:['A','AA','AAA'],AA:['AA','AAA'],AAA:['AAA']};
  for(const [mode,side] of groups)for(const minLamp of floor)for(const [minGrade,allowed] of Object.entries(thresholds)) {
    const p=settings({mode,side,levels:[12,9],minLamp,minGrade,record:true,upgrade:true});
    for(const [seen,where] of [['SP','1P'],['SP','2P'],['DP','1P'],['SP','']]) {
      for(const level of [12,11,9])for(const lamp of [-1,0,...floor])for(const dj of ['','B','A','AA','AAA']) {
        const r={...base,chart:seen+'N',key:'123-'+seen+'N',side:where,level,lamp,dj,prev:0,prevKind:'NO PLAY'};
        const fits=seen===mode&&(mode==='DP'||side===where)&&level!==11&&allowed.includes(dj)
          &&floor.indexOf(lamp)>=floor.indexOf(minLamp);
        for(const prior of [true,false]) {
          const expected=fits&&(!prior||[1,2,3].includes(lamp)||dj==='AAA');
          const result=judge(r,history(r,prior),p);
          if(!result.reason!==expected)assert.fail(JSON.stringify({p,r,prior,result,expected}));
          count++;
        }
      }
    }
  }
  t.diagnostic('筛选组合 '+count);
});

test('Q09 无可靠证据不出片。升灯与升分独立，AAA 加 1 分，BP 或其他行更新不算',()=>{
  const p=settings({minLamp:-4,record:true,upgrade:true});
  const expected=(extra,changes,prior=false)=>{
    const r={...base,...extra};
    const actual=judge(r,history(r,prior),p);
    assert.deepEqual(actual.changes,changes,JSON.stringify({extra,changes,actual}));
    assert.equal(!actual.reason,!!changes.length);
  };
  expected({prev:1,lamp:1,score:2997,bp:1,prevBp:75,improved:true,scoreImproved:true},[]);
  expected({prev:-1,prevScore:null,score:2999},[]);
  expected({prev:-1,prevScore:undefined,score:'3001',bp:0},[]);
  expected({prev:-1,scoreImproved:true,prevScore:null},['升分']);
  expected({prev:2,scoreConflict:true},[]);
  expected({prev:1,scoreConflict:true},['升灯']);
  expected({prev:1,prevConflict:true},['升分']);
  expected({prev:1,prevConflict:true,scoreConflict:true},[]);
  expected({prev:3,score:2998,prevScore:2997},['升分'],true);
  expected({prev:1,score:2998,prevScore:2997},['升灯','升分'],true);
  expected({prev:1,score:2998,prevScore:2997,dj:'AA'},['升灯'],true);
  expected({prev:0,lamp:-2,score:null,prevScore:null},[]);
  expected({prev:0,prevKind:'NO PLAY',lamp:-2,score:null,prevScore:null},['升灯']);
  expected({prev:-3,lamp:-2,score:null,prevScore:null},['升灯']);
  expected({prev:-3,lamp:-2,score:null,prevScore:null},[],true);
  expected({prev:1,lamp:1,dj:'',prevScore:2997,score:2998},['升分']);
  expected({prev:1,lamp:1,dj:'',prevScore:2997,score:2998},[],true);
  assert.match(judge({...base,dj:''},history(base,false),settings({minGrade:'A'})).reason,/评分未识别/);
  for (const pass of [true,false]) {
    const result=judge({dan:'十段',pass},history(base,false),settings({mode:'DP',minGrade:'AAA',minLamp:3}));
    assert.equal(!result.reason,pass);
  }
});

test('Q10 变更筛选、编码失败重试、同局二次扫描、清空与重启、切侧和不同谱面',()=>{
  const state=history(base,false);
  const skip=settings({levels:[11]});
  const match=settings({levels:[12],record:true});
  const r={...base,segment:segmentId('内容标识',{first:132.25},'SP-1P')};
  assert.match(judge(r,state,skip).reason,/等级/);
  observe(r,state,skip);
  assert.deepEqual(judge(r,state,match).changes,['升灯','升分']);
  observe(r,state,match);
  assert.deepEqual(judge(r,state,match).changes,['升灯','升分']);
  complete(r,state,match);
  const restored=JSON.parse(JSON.stringify(state));initialize(restored);
  assert.match(judge({...r,f:'移动后.mp4'},restored,match).reason,/已导出/);
  const side2={...r,side:'2P',segment:'另一个录制'};
  assert.ok(judge(side2,restored,settings({side:'2P',record:true})).reason);
  const different={...r,segment:'另一个谱面',chart:'SPL',key:'123-SPL'};
  assert.equal(judge(different,restored,match).reason,'');
  const dp={...r,segment:'双打',chart:'DPA',key:'123-DPA'};
  assert.equal(judge(dp,restored,settings({mode:'DP'})).reason,'');
  const lower={...r,segment:'误读历史更低',score:2900,prevScore:2800};
  assert.ok(judge(lower,restored,match).reason);
  assert.deepEqual(judge({...lower,lamp:3},restored,match).changes,['升灯']);
  assert.deepEqual(judge({...lower,score:2999},restored,match).changes,['升分']);
});

test('Q11 桌面管道拦截畸形设置，合法内容写盘，独立进程重启后保留',async t=>{
  const lab=await disposable(t);
  const orig=(await lab.view()).player;
  for(const bad of [{levels:[]},{levels:[0]},{levels:[13]},{levels:[10.2]},{levels:['9']},
    {side:'3P'},{mode:'AUTO'},{minLamp:0},{minGrade:'B'},{upgrade:1},{record:'yes'}]) {
    await assert.rejects(lab.ask({op:'savePlayer',player:{...orig,...bad}}));
    assert.deepEqual((await lab.view()).player,orig);
  }
  const custom={...orig,mode:'DP',side:'2P',levels:[11,8,1],minGrade:'AA',minLamp:-3,upgrade:false,record:true};
  await lab.ask({op:'savePlayer',player:custom});
  assert.deepEqual(lab.saved().player,custom);
  await lab.boot();
  assert.deepEqual((await lab.view()).player,custom);
});
