import * as THREE from 'three'
import { WebGPURenderer } from 'three/webgpu'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { Registry, defineEntity, box, neutralInput, Buttons } from '@schizo/engine'
import { buildStage } from '@schizo/stage'
import pawn from '../content/pawn/entity'
import pawnView from '../content/pawn/view'
import scooter from '../content/vehicles/electric-scooter/entity'
import scooterView from '../content/vehicles/electric-scooter/view'
import { SCOOTER_HALF } from '../content/vehicles/scooter-fit'
import { makeScooterPresentation } from '../content/vehicles/scooter-presentation.view'
const scene=new THREE.Scene();scene.background=new THREE.Color('#d5e1df')
const renderer=new WebGPURenderer({antialias:true});await renderer.init();renderer.setPixelRatio(Math.min(devicePixelRatio,1.5));renderer.setSize(innerWidth,innerHeight);document.body.append(renderer.domElement)
const camera=new THREE.PerspectiveCamera(40,innerWidth/innerHeight,.05,100);camera.position.set(3,2.2,3.2)
const controls=new OrbitControls(camera,renderer.domElement);controls.target.set(.5,.9,0);controls.enableDamping=true
scene.add(new THREE.HemisphereLight(0xffffff,0x7f9690,2.5));const sun=new THREE.DirectionalLight(0xfff4df,3);sun.position.set(4,7,3);scene.add(sun)
const registry=new Registry();registry.register('pawn',pawn);registry.register('player',pawn);registry.register('electric-scooter',scooter);registry.register('ground',defineEntity({parts:{body:{geometry:box(100,.2,100),pos:[0,-.1,0],fixed:true,friction:.8}}}))
let drive=false,brake=false,left=false,pulse=0,paused=false,tick=0,slow=false
const stage=await buildStage({name:'School scooter fit',group:'Rides',ticks:100000,props:[{def:'electric-scooter',pos:[.65,SCOOTER_HALF,0]}],input:()=>({...neutralInput(),move:[left?-1:0,0,drive?-1:0],buttons:(brake?Buttons.JUMP:0)|pulse})},scene,{registry,views:{pawn:pawnView,player:pawnView,'electric-scooter':scooterView}},{avatars:true,models:true})
const presentation=makeScooterPresentation(scene),$=(id:string)=>document.getElementById(id)!
$('hide').onclick=()=>{$('hide').textContent=document.body.classList.toggle('hide-controls')?'Show controls':'Hide controls'}
$('slow').onclick=()=>{slow=!slow;$('slow').classList.toggle('active',slow)}; $('step').onclick=()=>{paused=true;$('pause').textContent='Resume';for(let i=0;i<6;i++){stage.stepOne(tick++);pulse=0}};
const vehicle=()=>[...stage.world.entities.values()].find(e=>e.defName==='electric-scooter')!
for(const [id,side] of [['approach-left',-1],['approach-right',1]] as const)$(id).onclick=()=>{
  if(vehicle().ctx.seatOccupant('rider')!==null)return
  const body=stage.world.entities.get(stage.pawnId)!.ctx.part('body'),v=vehicle().ctx.part('chassis')
  body.setPosition(v.pointToWorld([side*.65,.895-SCOOTER_HALF,.075]));body.setRotation(v.rotation());body.setVelocity([0,0,0])
}
$('mount').onclick=()=>{pulse=Buttons.INTERACT}
addEventListener('keydown',event=>{if(event.code==='KeyE'&&!event.repeat)pulse=Buttons.INTERACT})
for(const [id,z] of [['approach-front',-.85],['approach-rear',.85]] as const)$(id).onclick=()=>{
  if(vehicle().ctx.seatOccupant('rider')!==null)return
  const body=stage.world.entities.get(stage.pawnId)!.ctx.part('body'),v=vehicle().ctx.part('chassis')
  body.setPosition(v.pointToWorld([0,.895-SCOOTER_HALF,z]));body.setVelocity([0,0,0])
}
for(const id of ['go','brake','left'])$(id).onclick=()=>{if(id==='go')drive=!drive;if(id==='brake')brake=!brake;if(id==='left')left=!left;$(id).classList.toggle('active',id==='go'?drive:id==='brake'?brake:left)}
$('light').onclick=()=>{pulse=Buttons.LIGHT};$('pause').onclick=()=>{paused=!paused;$('pause').textContent=paused?'Resume':'Pause'}
$('reset').onclick=async()=>{drive=brake=left=paused=false;pulse=tick=0;await stage.reset();for(const id of ['go','brake','left'])$(id).classList.remove('active');$('pause').textContent='Pause'}
for(const [id,offset] of Object.entries({front:[0,1.8,-3.5],side:[3,1.5,0],back:[0,1.8,3.5],close:[1,1.2,-.7]}))$(id).onclick=()=>{const p=vehicle().ctx.part('chassis').position();controls.target.set(p[0],id==='close'?.88:1,p[2]);camera.position.set(p[0]+offset[0]!,offset[1]!,p[2]+offset[2]!)}
addEventListener('resize',()=>{camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();renderer.setSize(innerWidth,innerHeight)})
let last=performance.now(),acc=0,lastCenter=new THREE.Vector3(.65,SCOOTER_HALF,0)
renderer.setAnimationLoop(()=>{const now=performance.now(),dt=Math.min(.05,(now-last)/1000);last=now;if(!paused){acc+=dt*(slow?.2:1);while(acc>=1/60){stage.stepOne(tick++);pulse=0;acc-=1/60}}stage.draw(1,0);stage.refreshSkins(paused?0:dt);presentation.update({dt:paused?0:dt,world:stage.world,playerId:stage.pawnId,health:null,hitPulse:null,aiming:false});const p=new THREE.Vector3(...vehicle().ctx.part('chassis').position());const delta=p.clone().sub(lastCenter);camera.position.add(delta);controls.target.add(delta);lastCenter.copy(p);controls.update();renderer.render(scene,camera);const m=presentation.metrics;$('status').textContent=`${m.note} ${m.phase} · ${Math.abs(Number(vehicle().state.speed)*3.6).toFixed(1)} km/h\nHand contact: ${m.hands.map(n=>(n*100).toFixed(1)).join(' / ')} cm\nFoot contact: ${m.feet.map(n=>(n*100).toFixed(1)).join(' / ')} cm`;})
