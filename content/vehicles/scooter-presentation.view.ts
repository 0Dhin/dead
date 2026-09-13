import { Object3D, Vector3, Quaternion, SpotLight, Color, type Scene, type Mesh } from 'three'
import type { EnvFrame } from '@schizo/client'
import { SCOOTER_SCALE as S, SCOOTER_HALF as HALF, ScooterPhase as Phase, ScooterBits as Bits, smoothBand as blend } from './scooter-fit'
const V = (x=0,y=0,z=0) => new Vector3(x,y,z)
const Q = () => new Quaternion()
const pos = (n:Object3D) => n.getWorldPosition(V())
const rot = (n:Object3D) => n.getWorldQuaternion(Q())
function worldRotation(n:Object3D,q:Quaternion) { n.quaternion.copy(rot(n.parent!).invert().multiply(q)); n.updateMatrix(); n.updateMatrixWorld(true) }
function aim(n:Object3D,from:Vector3,to:Vector3) { if(from.lengthSq()<1e-10||to.lengthSq()<1e-10)return; worldRotation(n,Q().setFromUnitVectors(from.normalize(),to.normalize()).multiply(rot(n))) }
// Two-bone IK measured on the actual VRM, rather than its taller proxy rig.
export function solveScooterLimb(a:Object3D,b:Object3D,c:Object3D,target:Vector3,pole:Vector3) {
  const ap=pos(a),bp=pos(b),cp=pos(c),l1=ap.distanceTo(bp),l2=bp.distanceTo(cp)
  const axis=target.clone().sub(ap),distance=Math.max(Math.abs(l1-l2)+.0001,Math.min(l1+l2-.0001,axis.length()))
  axis.normalize();const bend=pole.clone().sub(ap).addScaledVector(axis,-pole.clone().sub(ap).dot(axis)).normalize()
  const along=(l1*l1-l2*l2+distance*distance)/(2*distance)
  const elbow=ap.clone().addScaledVector(axis,along).addScaledVector(bend,Math.sqrt(Math.max(0,l1*l1-along*along)))
  aim(a,bp.sub(ap),elbow.sub(ap));aim(b,pos(c).sub(pos(b)),target.clone().sub(pos(b)))
}
type Limb={arm:Object3D; fore:Object3D; hand:Object3D; thigh:Object3D; shin:Object3D; foot:Object3D; sign:number; footQ:Quaternion; restArm:Quaternion; restFore:Quaternion; restHand:Quaternion; fingers:{bone:Object3D;rest:Quaternion}[]}
type Endpoints={hands:Vector3[];feet:Vector3[]}
type Rider={root:Object3D;hips:Object3D;chest:Object3D;limbs:Limb[];phase:number;from:Endpoints|null;last:Endpoints|null;kickContact:Vector3|null; hipToCenter:number; fingers:Object3D[]}
function riderOf(root:Object3D):Rider|null {
  const hips=root.getObjectByName('hips'),chest=root.getObjectByName('chest')
  if(!hips||!chest)return null
  const limbs:Limb[]=[]
  for(const [suffix,sign] of [['L',-1],['R',1]] as const){
    const names=['upper_arm','lower_arm','hand','upper_leg','lower_leg','foot'].map(n=>root.getObjectByName(n+'.'+suffix)??root.getObjectByName(n+suffix))
    if(names.some(n=>!n))return null
    const [arm,fore,hand,thigh,shin,foot]=names as Object3D[]
    const fingers:{bone:Object3D;rest:Quaternion}[]=[]
    hand!.traverse(n=>{if(n!==hand&&n.type==='Bone')fingers.push({bone:n,rest:n.quaternion.clone()})})
    limbs.push({arm:arm!,fore:fore!,hand:hand!,thigh:thigh!,shin:shin!,foot:foot!,sign,footQ:rot(foot!),restArm:arm!.quaternion.clone(),restFore:fore!.quaternion.clone(),restHand:hand!.quaternion.clone(),fingers})
  }
  const fingers:Object3D[]=[];root.traverse(n=>{if(/^(thumb|index|middle|ring|little|pinky)/i.test(n.name))fingers.push(n)})
  return {root,hips,chest,limbs,phase:-1,from:null,last:null,kickContact:null,hipToCenter:-.3,fingers}
}
const endpoints=(r:Rider):Endpoints=>({hands:r.limbs.map(l=>pos(l.hand)),feet:r.limbs.map(l=>pos(l.foot))})
// The environment calls this after the stock avatar retarget, before drawing.
// It only edits rendered transforms. Sim ownership stays in the seat/intent lanes.
export function makeScooterPresentation(scene:Scene) {
  const riders=new WeakMap<Object3D,Rider>(),previous=new WeakMap<Object3D,Vector3>()
  let roots:Object3D[]=[],models:Object3D[]=[],avatars:Object3D[]=[]
  const metrics={phase:'parked',hands:[0,0],feet:[0,0],bound:false,note:''}
  function update(f:EnvFrame) {
    const vehicles=[...f.world.entities.values()].filter(e=>e.defName==='electric-scooter')
    if(!vehicles.length)return
    // Rebind only when top-level model/avatar roots change. Walking the whole
    // furnished campus for two objects every frame would dominate this feature.
    if(scene.children.length!==roots.length||scene.children.some((n,i)=>n!==roots[i])){
      roots=[...scene.children];models=[];avatars=[]
      scene.traverse(n=>{if(n.userData.scooterVisual)models.push(n);if(n.userData.schizoAvatar)avatars.push(n)})
    }
    for(const ent of vehicles){
      const p=V(...ent.ctx.part('chassis').position()),q=Q().fromArray(ent.ctx.part('chassis').rotation())
      const model=models.find(n=>pos(n).distanceTo(p)<.5);if(!model)continue
      const phase=ent.animState,flags=ent.animFlags,progress=(flags&1023)/1023,side=flags&Bits.LEFT?-1:1,braking=!!(flags&Bits.BRAKE)
      const target=(x:number,y:number,z:number)=>V(x*S,y*S-HALF,z*S).applyQuaternion(q).add(p)
      const folded=phase===Phase.PARKED?0:phase===Phase.BOARD?blend(progress,.48,.8):phase===Phase.EXIT?1-blend(progress,.65,1):1
      const stand=model.getObjectByName('ScooterKickstand');if(stand)stand.rotation.x=Math.PI/2*folded
      const last=previous.get(model),motion=last?p.clone().sub(last).dot(V(0,0,-1).applyQuaternion(q)):0
      previous.set(model,p.clone())
      for(const name of ['ScooterWheelFront','ScooterWheelRear']){const wheel=model.getObjectByName(name);if(wheel&&Math.abs(motion)<1)wheel.rotation.x+=motion/(Number(wheel.userData.wheelRadius)*S)}
      let head=model.getObjectByName('DeadScooterHeadlight') as SpotLight|undefined
      if(!head){head=new SpotLight(0xfff2da,0,14,.42,.6,1.3);head.name='DeadScooterHeadlight';head.position.set(0,1.10*S-HALF,-.31*S);const to=new Object3D();to.position.set(0,-HALF,-8);model.add(head,to);head.target=to}
      head.intensity=flags&Bits.LIGHT?18:0
      model.traverse(n=>{const m=(n as Mesh).material;if(!m||!/Red.Light/.test(n.name))return;for(const mat of Array.isArray(m)?m:[m]){const mm=mat as typeof mat&{emissive?:Color;emissiveIntensity:number};if(mm.emissive){mm.emissive.set(0xff2410);mm.emissiveIntensity=braking&&phase!==Phase.PARKED?2:.15}}})
      if(phase===Phase.PARKED){
        metrics.phase='parked'
        for(const avatar of avatars){let r=riders.get(avatar);if(!r){r=riderOf(avatar)??undefined;if(r)riders.set(avatar,r)}if(r){
          r.last=endpoints(r);r.phase=Phase.PARKED
          const hip=pos(r.hips),near=[...f.world.entities.values()].filter(e=>e.riderHalf!==undefined).sort((a,b)=>V(...a.ctx.part('body').position()).distanceToSquared(hip)-V(...b.ctx.part('body').position()).distanceToSquared(hip))[0]
          if(near&&!near.ctx.ownerSeat()){
            r.hipToCenter=hip.y-near.ctx.part('body').position()[1]
            const inverse=Q().fromArray(near.ctx.part('body').rotation()).invert()
            for(const limb of r.limbs){
              limb.footQ=inverse.clone().multiply(rot(limb.foot))
            }
          }
        }}
        continue
      }
      metrics.phase=['parked','stepping on','push off','riding','stepping off','foot recovery'][phase]??'riding'
      const owner=ent.ctx.seatOccupant('rider'),pawn=[...f.world.entities.values()].find(e=>e.riderHalf!==undefined&&e.owner===owner)
      if(!pawn){metrics.note='Waiting for rider: '+owner;continue}
      const pawnPos=V(...pawn.ctx.part('body').position())
      const avatar=avatars.map(root=>({root,hip:root.getObjectByName('hips')})).filter(a=>a.hip).sort((a,b)=>pos(a.hip!).distanceToSquared(pawnPos)-pos(b.hip!).distanceToSquared(pawnPos))[0]?.root
      if(!avatar){metrics.note='Waiting for avatar hips: '+avatars.length;continue}
      let r=riders.get(avatar);if(!r){r=riderOf(avatar)??undefined;if(!r){metrics.note='Waiting for limb bones';continue}riders.set(avatar,r)}
      metrics.note='Avatar contact fitting active'
      const current=endpoints(r)
      if(r.phase!==phase){r.from=r.last??current;r.phase=phase;if(phase===Phase.KICK)r.kickContact=target(side*.36,.10,-.20)}
      const weight=phase===Phase.BOARD?blend(progress,.04,.55):phase===Phase.EXIT?1-blend(progress,.52,1):1
      const lean=((flags>>>10&255)/127-1)*.065
      r.chest.rotateX(-.055*weight+(braking?.06:0));r.hips.rotateZ(lean)
      // The stock seated retarget removes the short-leg hip correction for a
      // chair cushion. Standing on a deck needs the measured standing offset.
      const correctedHip=pos(r.hips);correctedHip.y=pawnPos.y+r.hipToCenter-.025*weight
      r.hips.position.copy(r.hips.parent!.worldToLocal(correctedHip))
      r.hips.updateMatrix();r.hips.updateMatrixWorld(true)
      // Lower the pelvis while the pushing foot is on the ground, preserving reach.
      if(phase===Phase.KICK){const w=progress<.25?blend(progress,0,.25):1-blend(progress,.72,1);const hp=pos(r.hips);hp.y-=.08*w;r.hips.position.copy(r.hips.parent!.worldToLocal(hp))}
      r.hips.updateMatrix();r.chest.updateMatrix();avatar.updateMatrixWorld(true)
      if((phase===Phase.KICK||phase===Phase.RECOVER)&&r.kickContact){
        const index=r.limbs.findIndex(l=>l.sign===side),limb=r.limbs[index]!
        let foot=target(side*.045,.265,index===0?.015:.225)
        if(phase===Phase.RECOVER){const t=blend(progress);foot.lerpVectors(r.from!.feet[index]!,foot,t);foot.y+=Math.sin(Math.PI*t)*.045}
        else if(progress<.25){const t=blend(progress,0,.25);foot.lerp(r.kickContact,t);foot.y+=Math.sin(Math.PI*t)*.07}
        else if(progress<=.72)foot.copy(r.kickContact)
        else{const t=blend(progress,.72,1);foot=r.kickContact.clone().lerp(foot,t);foot.y+=Math.sin(Math.PI*t)*.07}
        const thigh=pos(limb.thigh),knee=pos(limb.shin),ankle=pos(limb.foot)
        const reach=thigh.distanceTo(knee)+knee.distanceTo(ankle)-.004
        const horizontal=(thigh.x-foot.x)**2+(thigh.z-foot.z)**2
        const maxY=foot.y+Math.sqrt(Math.max(.0001,reach*reach-horizontal))
        const drop=Math.max(0,thigh.y-maxY)
        if(drop){const hip=pos(r.hips);hip.y-=drop;r.hips.position.copy(r.hips.parent!.worldToLocal(hip));r.hips.updateMatrix();avatar.updateMatrixWorld(true)}
      }
      const handErrors:number[]=[],footErrors:number[]=[]
      r.limbs.forEach((limb,i)=>{
        // The pawn's scooter fallback now samples its relaxed idle each frame.
        // Capture that fresh retarget BEFORE solving contact, never a pose from
        // before mounting (which may have been walking or holding a weapon).
        limb.restArm.copy(limb.arm.quaternion);limb.restFore.copy(limb.fore.quaternion);limb.restHand.copy(limb.hand.quaternion)
        for(const finger of limb.fingers)finger.rest.copy(finger.bone.quaternion)
        const sign=limb.sign,lead=sign===side,nearFoot=sign===-side
        const grip=target(sign*.185,1.183+.035,-.272+.055)
        let foot=target(sign*.045,.265,i===0?.015:.225)
        if(phase===Phase.KICK&&lead&&r.kickContact){
          if(progress<.25){const t=blend(progress,0,.25);foot.lerp(r.kickContact,t);foot.y+=Math.sin(Math.PI*t)*.07}
          else if(progress<=.72)foot.copy(r.kickContact)
          else{const t=blend(progress,.72,1);foot=r.kickContact.clone().lerp(foot,t);foot.y+=Math.sin(Math.PI*t)*.07}
        }
        if(phase===Phase.RECOVER&&lead){const t=blend(progress);foot.lerpVectors(r.from!.feet[i]!,foot,t);foot.y+=Math.sin(Math.PI*t)*.045}
        if(phase===Phase.BOARD){
          const h=blend(progress,0,.48),t=nearFoot?blend(progress,.18,.58):blend(progress,.55,.94)
          grip.lerpVectors(r.from!.hands[i]!,grip,h);foot.lerpVectors(r.from!.feet[i]!,foot,t);foot.y+=Math.sin(Math.PI*t)*.095
        }else if(phase===Phase.EXIT){
          const t=lead?blend(progress,.04,.48):blend(progress,.43,.88),end=target(side*.65/S+sign*.09/S,.105,.075/S)
          foot.lerpVectors(r.from!.feet[i]!,end,t);foot.y+=Math.sin(Math.PI*t)*.065
        }
        // Release toward this frame's idle on the corrected torso. The endpoint,
        // wrist and fingers use the same source instead of independent poses.
        const release=phase===Phase.EXIT?blend(progress,lead?.10:.20,lead?.70:.82):0
        let relaxedHand:Quaternion|undefined,relaxedElbow:Vector3|undefined
        if(phase===Phase.EXIT){
          limb.arm.quaternion.copy(limb.restArm);limb.fore.quaternion.copy(limb.restFore);limb.hand.quaternion.copy(limb.restHand)
          limb.arm.updateMatrix();limb.fore.updateMatrix();limb.hand.updateMatrix();limb.arm.updateMatrixWorld(true)
          grip.lerp(pos(limb.hand),release);relaxedHand=rot(limb.hand);relaxedElbow=pos(limb.fore)
        }
        const pole=target(sign*.48,.94,.14)
        if(relaxedElbow)pole.lerp(relaxedElbow,release)
        solveScooterLimb(limb.arm,limb.fore,limb.hand,grip,pole)
        // A direction alone leaves wrist roll unconstrained (the thumbs-up
        // failure). In this VRM fingers run along ±X and the palm faces -Y.
        // Fix both axes: fingers forward, palms down, thumbs on the inner side.
        const handWeight=phase===Phase.BOARD?blend(progress,0,.48):1-release
        const gripRotation=q.clone().multiply(Q().setFromAxisAngle(V(0,1,0),sign*Math.PI/2))
        worldRotation(limb.hand,(relaxedHand??rot(limb.hand)).slerp(gripRotation,handWeight))
        for(const {bone:n,rest} of limb.fingers){
          n.quaternion.copy(rest)
          const curl=n.name.startsWith('thumb')?.65:n.name.includes('proximal')?.55:1.05
          const brakeFinger=sign===-1&&n.name.startsWith('index')
          n.rotateZ(-sign*curl*handWeight*(brakeFinger?(braking?1:.45):1));n.updateMatrix()
        }
        if(phase===Phase.EXIT){
          const settle=blend(progress,.82,1)
          limb.arm.quaternion.slerp(limb.restArm,settle);limb.fore.quaternion.slerp(limb.restFore,settle);limb.hand.quaternion.slerp(limb.restHand,settle)
          limb.arm.updateMatrix();limb.fore.updateMatrix();limb.hand.updateMatrix();limb.arm.updateMatrixWorld(true)
        }
        limb.hand.updateMatrixWorld(true)
        solveScooterLimb(limb.thigh,limb.shin,limb.foot,foot,target(sign*.16,.5,-.4))
        worldRotation(limb.foot,q.clone().multiply(r.limbs[i]!.footQ))
        handErrors.push(pos(limb.hand).distanceTo(grip));footErrors.push(pos(limb.foot).distanceTo(foot))
      })
      avatar.updateMatrixWorld(true);r.last=endpoints(r)
      metrics.phase=['parked','stepping on','push off','riding','stepping off','foot recovery'][phase]??'riding';metrics.hands=handErrors;metrics.feet=footErrors;metrics.bound=true
    }
  }
  return {update,metrics}
}
