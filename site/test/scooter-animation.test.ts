import { describe, it, expect } from 'vitest'
import { Bone, Object3D, Scene, Vector3 } from 'three'
import type { EnvFrame } from '@schizo/client'
import { makeScooterPresentation, solveScooterLimb } from '../../content/vehicles/scooter-presentation.view'
import { ScooterPhase, SCOOTER_HALF } from '../../content/vehicles/scooter-fit'
import { makeScooterIdle, relaxedScooterArms } from '../../content/pawn/scooter-idle.view'
import type { PoseClipCtx } from '@schizo/client/def'

describe('Scooter avatar contact solver', () => {
  it('keeps the relaxed idle after dismount, then releases it when walking or wielding', () => {
    const policy=makeScooterIdle()
    const c={id:9,idleT:30,mode:'ground',speed:0,crouch:0,wield:0,stagger:0,state:0} as PoseClipCtx
    expect(policy.resting(c)).toBe(false)
    policy.seated(c)
    expect(policy.resting({...c,idleT:45})).toBe(true)
    const raised={armL:{x:1.5},armR:{x:1.5},handL:{z:1},handR:{z:-1}}
    const neutral={}
    relaxedScooterArms(raised,c);relaxedScooterArms(neutral,c)
    expect(raised).toEqual(neutral)
    expect(policy.resting({...c,idleT:46,speed:2})).toBe(false)
    expect(policy.resting({...c,idleT:47})).toBe(false)
    policy.seated(c)
    expect(policy.resting({...c,idleT:31,wield:1})).toBe(false)
  })
  it('releases both hands to the live idle instead of the pre-mount pose, including fingers', () => {
    const scene=new Scene(),avatar=new Object3D(),model=new Object3D()
    avatar.userData.schizoAvatar=true;model.userData.scooterVisual=true;model.position.y=SCOOTER_HALF
    scene.add(avatar,model)
    const add=(parent:Object3D,name:string,x=0,y=0,z=0)=>{const b=new Bone();b.name=name;b.position.set(x,y,z);parent.add(b);return b}
    const hips=add(avatar,'hips',0,.9),chest=add(hips,'chest',0,.3)
    const arms=['L','R'].map((suffix,i)=>{
      const sign=i===0?-1:1,arm=add(chest,'upper_arm'+suffix,sign*.15),fore=add(arm,'lower_arm'+suffix,0,-.25),hand=add(fore,'hand'+suffix,0,-.22)
      const finger=add(hand,'index_proximal'+suffix,sign*.06),thigh=add(hips,'upper_leg'+suffix,sign*.09),shin=add(thigh,'lower_leg'+suffix,0,-.35)
      add(shin,'foot'+suffix,0,-.35)
      arm.rotation.x=1.1;fore.rotation.x=.8;finger.rotation.z=.9
      return {arm,fore,hand,finger}
    })
    const compose=()=>{avatar.traverse(n=>{n.updateMatrix();n.matrixAutoUpdate=false});avatar.updateMatrixWorld(true)}
    compose()
    let seated=false
    const vehicle={defName:'electric-scooter',animState:ScooterPhase.PARKED as number,animFlags:0,ctx:{part:()=>({position:()=>[0,SCOOTER_HALF,0],rotation:()=>[0,0,0,1]}),seatOccupant:()=>seated?1:null}}
    const pawn={defName:'pawn',riderHalf:.875,owner:1,ctx:{part:()=>({position:()=>[0,.875,0],rotation:()=>[0,0,0,1]}),ownerSeat:()=>seated?{posture:'scooter'}:null}}
    const frame={world:{entities:new Map<number,unknown>([[1,vehicle],[2,pawn]])},dt:1/60} as unknown as EnvFrame
    const presentation=makeScooterPresentation(scene)
    presentation.update(frame) // The old implementation cached this raised-arm pose.
    seated=true;vehicle.animState=ScooterPhase.RIDE;presentation.update(frame)
    const idle=arms.map(({arm,fore,hand,finger},i)=>{
      arm.quaternion.setFromAxisAngle(new Vector3(0,0,1),i===0?.08:-.08)
      fore.quaternion.setFromAxisAngle(new Vector3(1,0,0),.12)
      hand.quaternion.setFromAxisAngle(new Vector3(0,1,0),i===0?.15:-.15)
      finger.quaternion.identity()
      return [arm,fore,hand,finger].map(n=>n.quaternion.clone())
    })
    compose();vehicle.animState=ScooterPhase.EXIT;vehicle.animFlags=1023
    presentation.update(frame)
    arms.forEach((limb,i)=>[limb.arm,limb.fore,limb.hand,limb.finger].forEach((n,j)=>expect(n.quaternion.angleTo(idle[i]![j]!)).toBeLessThan(.00001)))
  })
  it('places a frozen VRM-style bone chain on its target without stretching its segments', () => {
    const root=new Object3D(),a=new Object3D(),b=new Object3D(),c=new Object3D()
    root.scale.setScalar(.73);root.rotation.y=.6;root.add(a);a.add(b);b.add(c)
    b.position.y=-.4;c.position.y=-.35
    root.traverse(n=>{n.updateMatrix();n.matrixAutoUpdate=false});root.updateMatrixWorld(true)
    const target=new Vector3(.18,-.38,.15),pole=new Vector3(0,-.2,1)
    solveScooterLimb(a,b,c,target,pole)
    expect(c.getWorldPosition(new Vector3()).distanceTo(target)).toBeLessThan(.0001)
    expect(b.position.length()).toBeCloseTo(.4,7)
    expect(c.position.length()).toBeCloseTo(.35,7)
  })
})
