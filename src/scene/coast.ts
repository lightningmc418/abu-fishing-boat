import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { LAYOUT } from '../palette';
import type { DeckItem } from './boat';

export function outfit(boat: THREE.Group, items: DeckItem[]) {
  function prop(id:string,name:string,hint:string,x:number,z:number,w:number,h:number,depth:number,y=0.205) {
    const root=new THREE.Group();
    root.position.set(x,LAYOUT.deckY+y,z);
    boat.add(root);
    items.push({id,name,hint,root,hw:w/2,hd:depth/2,height:h,lightness:0.1,parts:{},
      basePos:root.position.clone(),baseScale:root.scale.clone(),baseRot:root.rotation.clone()});
    return root;
  }
  function part(parent:THREE.Group,geo:THREE.BufferGeometry,color:number,x:number,y:number,z:number) {
    const m=new THREE.Mesh(geo,new THREE.MeshStandardMaterial({color,flatShading:true,roughness:0.46}));
    m.position.set(x,y,z);
    parent.add(m);
    return m;
  }
  const radio=prop('radio','海风收音机','切换电台或关闭',-0.385,-2.33,0.29,0.19,0.11);
  part(radio,new THREE.BoxGeometry(0.29,0.17,0.11),0xefe3c4,0,0.085,0);
  part(radio,new THREE.BoxGeometry(0.15,0.128,0.008),0x233449,-0.054,0.085,0.056);
  for(let i=0;i<8;i++) part(radio,new THREE.BoxGeometry(0.144,0.005,0.01),0x96a3a4,-0.054,0.03+i*0.015,0.058);
  for(const x of [0.057,0.107]) part(radio,new THREE.CylinderGeometry(0.018,0.018,0.018,8),0x30455a,x,0.052,0.06).rotation.x=Math.PI/2;
  const dial=part(radio,new THREE.BoxGeometry(0.092,0.044,0.01),0x33999d,0.08,0.117,0.056);
  dial.name='dial';
  part(radio,new THREE.CylinderGeometry(0.002,0.004,0.23,5),0x809aaa,-0.14,0.27,0).rotation.z=0.25;
  const soda=prop('soda','波子汽水','喝一口',-0.123,-2.31,0.12,0.256,0.12);
  const glass=part(soda,new THREE.LatheGeometry([[0,0],[0.046,0],[0.05,0.018],[0.05,0.152],[0.025,0.194],[0.02,0.236],[0.026,0.245],[0.026,0.255]].map(([x,y])=>new THREE.Vector2(x,y)),10),0xb5faff,0,0,0);
  Object.assign(glass.material,{transparent:true,opacity:0.46,depthWrite:false,side:THREE.DoubleSide,roughness:0.13});
  part(soda,new THREE.CylinderGeometry(0.045,0.045,0.14,10),0x167ae7,0,0.079,0).name='juice';
  part(soda,new THREE.CylinderGeometry(0.052,0.052,0.069,10),0x133a91,0,0.1,0);
  for(const y of [0.066,0.134]) part(soda,new THREE.CylinderGeometry(0.053,0.053,0.006,10),0xfff8de,0,y,0);
  // 防晒霜放在收音机侧边。
  const cream=new THREE.Group();
  cream.position.set(-0.594,LAYOUT.deckY+0.205,-2.265);
  boat.add(cream);
  part(cream,new THREE.CylinderGeometry(0.034,0.026,0.115,8),0xffefd1,0,0.081,0);
  part(cream,new THREE.CylinderGeometry(0.027,0.027,0.025,8),0xf78e35,0,0.013,0);
  part(cream,new THREE.CylinderGeometry(0.033,0.031,0.027,8),0xfbac31,0,0.084,0);
  const lamp=prop('lamp','露营灯','切换自动、常亮、关闭',-0.395,-1.925,0.16,0.285,0.16,0);
  for(const y of [0.034,0.213]) part(lamp,new THREE.CylinderGeometry(0.065,0.084,0.056,8),0x254353,0,y,0);
  const globe=part(lamp,new THREE.CylinderGeometry(0.054,0.054,0.135,8),0xefddbd,0,0.124,0);
  part(lamp,new THREE.TorusGeometry(0.048,0.005,5,10,Math.PI),0x657686,0,0.237,0);
  const bulb=new THREE.PointLight(0xffac58,0,3.9,1.6);
  bulb.position.y=0.32;
  lamp.add(bulb);
  return (t:number,sun:number)=>{
    const mode=lamp.userData.mode??0;
    const power=mode===0 ? 1-THREE.MathUtils.smoothstep(sun,-0.08,0.18) : mode===1 ? 1 : 0;
    bulb.intensity=power*0.84;
    globe.material.emissive.setRGB(power*2,power*0.92,power*0.26);
    dial.material.emissive.setRGB(0,radio.userData.on ? 0.6+Math.sin(t*4)*0.2 : 0,0.08);
  };
}

// 远景按材质颜色合并为一个网格，灯塔灯光单独控制。
export function reef(scene:THREE.Scene) {
  const pieces:THREE.BufferGeometry[]=[];
  function add(g:THREE.BufferGeometry,color:number,x:number,y:number,z:number,tilt=0,yaw=0){
    const geo=g.index ? g.toNonIndexed() : g;
    geo.rotateZ(tilt).rotateY(yaw).translate(x,y,z);
    const colors=new Float32Array(geo.attributes.position.count*3);
    const c=new THREE.Color(color);
    for(let i=0;i<colors.length;i+=3)c.toArray(colors,i);
    geo.setAttribute('color',new THREE.BufferAttribute(colors,3));
    pieces.push(geo);
  }
  add(new THREE.SphereGeometry(1,21,7).scale(17,2.15,8),0xffedb3,0,-0.42,0);
  for(let i=0;i<36;i++){
    const x=14*Math.cos(i*2.4), z=Math.sin(i*2.4)*4;
    add(new THREE.DodecahedronGeometry(1+i%4*0.42),i%5===0 ? 0x627579 : [0x32844a,0x75b943,0x438f46][i%3],x,0.65,z);
  }
  for(const x of [-11,-8,-3,1,11]){
    const h=4.8+Math.cos(x)*1.5;
    add(new THREE.CylinderGeometry(0.135,0.28,h,6),0x805637,x,1+h/2,1,0.17);
    for(let i=0;i<9;i++){
      const a=i*2.4;
      const blade=new THREE.OctahedronGeometry(1).scale(1.96,0.23,0.63);
      add(blade,i%2 ? 0x30834c : 0x6cb643,x-h*0.085+Math.cos(a)*1.38,h+0.9,1-Math.sin(a)*1.38,-0.46+i%3*0.42,a);
    }
  }
  for(let i=0;i<4;i++)add(new THREE.CylinderGeometry(1.23-i*0.13,1.36-i*0.13,1.6,10),i%2 ? 0xc04434 : 0xfff6dc,6,2.2+1.6*i,-1);
  add(new THREE.ConeGeometry(1.33,1.45,10),0x344a66,6,9.65,-1);
  // 礁石与淡色浪线
  for(let i=0;i<14;i++) {
    const x=15*Math.sin(i*3.7);
    add(new THREE.DodecahedronGeometry(0.4+(i%4)*0.18),0x637589,x,0.15,7*Math.sqrt(1-x*x/260));
  }
  const island=new THREE.Mesh(mergeGeometries(pieces),new THREE.MeshStandardMaterial({vertexColors:true,flatShading:true}));
  island.position.set(-48,0,-89);
  const beacon=new THREE.Mesh(new THREE.CylinderGeometry(0.82,0.82,1.2,10),new THREE.MeshBasicMaterial());
  beacon.position.set(6,8.38,-1);
  island.add(beacon);
  scene.add(island);
  return (t:number,sun:number)=>beacon.material.color.setRGB(1,0.83,0.48).multiplyScalar(sun<0.1 ? 1+5*Math.pow(Math.max(0,Math.cos(t*1.6)),12) : 0.85);
}
