'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {disposable}=require('./lab.cjs');
const {sourceId,segmentId}=require('../../player.cjs');
const {clipTitle}=require('../../export.cjs');
const {publishFields}=require('../../bili-settings.cjs');
const {meta}=require('../../bili.cjs');
const fs=require('node:fs'),path=require('node:path');
const date='2026-12-29';
const row={title:'交叉测试曲',level:11,chart:'SPN',key:'测试-SPN',lamp:1,side:'1P',at:125,date,sure:true,ok:true};

test('Q12 六档灯色逐项核对文件名、投稿简介、每日统计和 CSV 列；旧未白不猜灯色',async t=>{
  const values=[[-4,'AC','ASSIST CLEAR'],[-3,'EC','EASY CLEAR'],[-2,'C','CLEAR'],
    [1,'HC','HARD CLEAR'],[2,'EXC','EX HARD CLEAR'],[3,'FC','FULLCOMBO CLEAR']];
  const rows=values.map(([lamp,code,clear],i)=>{
    const r={...row,lamp,id:'demo'+i,key:'test'+i+'-SPN',out:'虚拟路径'+i+'.mp4',posting:{device:'',style:''}};
    assert.equal(clipTitle(r),'【IIDX34】交叉测试曲 SPN '+code);
    const m=meta(r);
    assert.equal(m.title,clipTitle(r));
    assert.ok(m.desc.split('\n').includes('通关：'+clear));
    assert.equal(m.group,'');
    assert.equal(m.quiet,false);
    assert.equal(m.declaration,'内容无需标注');
    return r;
  });
  rows.push({...row,id:'old',prev:0,lamp:0});
  rows.push({...row,id:'unknown',prev:-1,lamp:-1});
  rows.push({date,id:'pass',dan:'十段',pass:true,at:390,title:'十段'});
  const lab=await disposable(t,{data:{rows,history:{'测试-SPN':0},done:{}}});
  assert.deepEqual((await lab.ask({op:'daily'}))[date],{结算:9,白灯:1,闪灯:1,全连:1,合格:1,成片:6,蓝灯:1,绿灯:1,紫灯:1});
  const [heads,counts]=lab.csv().trim().split(/\r?\n/).map(line=>line.split(','));
  assert.deepEqual(Object.fromEntries(heads.map((h,i)=>[h,counts[i]])),{
    日期:date,检测结算:'9',HC:'1',EXC:'1',FC:'1',段位合格:'1',已剪视频:'6',C:'1',EC:'1',AC:'1'
  });
});

test('Q13 同内容换路径沿用片段编号，换游戏布局或变更录制内容重新识别',()=>{
  const temp=fs.mkdtempSync(path.join(__dirname,'run-'));
  const a=path.join(temp,'原文件.bin'),b=path.join(temp,'移动 1.bin');
  try{
    const data=Buffer.alloc(3*1024*1024,67);
    fs.writeFileSync(a,data);fs.copyFileSync(a,b,fs.constants.COPYFILE_EXCL);
    const id=sourceId(a),hit={first:10.25,at:11};
    assert.equal(sourceId(b),id);
    assert.equal(segmentId(id,hit,'SP-1P'),segmentId(sourceId(b),{...hit,at:11.25},'SP-1P'));
    assert.notEqual(segmentId(id,hit,'SP-1P'),segmentId(id,hit,'SP-2P'));
    assert.notEqual(segmentId(id,hit,'SP-1P'),segmentId(id,hit,'DP'));
    data[data.length>>>1]=97;
    fs.writeFileSync(b,data);
    assert.notEqual(sourceId(b),id);
  } finally {
    assert.equal(path.dirname(fs.realpathSync(temp)),fs.realpathSync(__dirname));
    for(const f of [a,b])if(fs.existsSync(f))fs.unlinkSync(f);
    fs.rmdirSync(temp);
  }
});

test('Q14 旧版与无效投稿设置默认关闭，合集与标签校验，关闭自动投稿后忽略目录',()=>{
  for(const v of [{},{autoPublish:'true',quiet:true},{join:1,quiet:1},{autoPublish:1,quiet:true}]) {
    const p=publishFields(v);
    assert.equal(p.autoPublish,false);
    assert.equal(p.quiet,false);
    assert.equal(p.join,false);
  }
  assert.throws(()=>publishFields({join:true,group:'   '}),/合集/);
  assert.throws(()=>publishFields({cover:'current'}));
  assert.throws(()=>publishFields({cover:'local',autoPublish:true,folder:''}),/目录|文件夹/);
  assert.doesNotThrow(()=>publishFields({cover:'recommend',autoPublish:true,folder:''}));
  assert.doesNotThrow(()=>publishFields({cover:'local',autoPublish:false,folder:''}));
  assert.deepEqual(publishFields({tags:'a， A  , b 、 B、 名 称 '}).tags,['a','b','名 称']);
  assert.deepEqual(publishFields({tags:''}).tags,[]);
  assert.throws(()=>publishFields({tags:'a,b,c,d,e,f,g,h,i,j,k'}),/10/);
  const hidden='C:\\Users\\test\\超长路径\\album';
  const prefs={autoPublish:true,cover:'local',folder:hidden,join:true,group:'个人歌单',quiet:true,tags:[]};
  const m=meta({...row,publish:prefs});
  assert.equal(m.quiet,true);assert.equal(m.group,'个人歌单');assert.deepEqual(m.tags,[]);
  assert.doesNotMatch(JSON.stringify(m),/超长路径|album/);
});

test('Q15 上传或提交时退出，重启必须保留待确认状态且禁止自动重试',async t=>{
  const transition={sending:'uncertain',checking:'review',submitting:'unconfirmed',submitted:'submitted',unconfirmed:'unconfirmed'};
  const rows=Object.keys(transition).map(phase=>({...row,id:phase,out:phase+'.mp4',bili:{phase}}));
  const lab=await disposable(t,{data:{rows,history:{},done:{}}});
  for(let i=0;i<2;i++) {
    const v=await lab.view();
    assert.equal(v.delivery.active,null);assert.equal(v.delivery.waiting,0);
    for(const r of v.rows) {
      assert.equal(r.phase,transition[r.id],'重启前 '+r.id);
      assert.equal(r.canSelectUpload,false);
    }
    if(!i)await lab.boot();
  }
  assert.deepEqual(lab.ops,[]);
});
