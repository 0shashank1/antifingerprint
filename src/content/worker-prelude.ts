/**
 * Generates a self-contained Worker / SharedWorker farbling prelude.
 *
 * Prepended to worker scripts via Blob wrapper so Web Workers & SharedWorkers
 * produce the exact same per-site farbled values as the top-level frame for:
 * - Navigator (hardwareConcurrency, deviceMemory, languages, userAgent/platform in strict)
 * - OffscreenCanvas.convertToBlob
 * - WebGL / WebGL2
 * - Performance / Date timing precision
 * - NetworkInformation (navigator.connection)
 * - Timezone & Intl (when enabled)
 * - Function.prototype.toString anti-detection
 */
import type { ProtectionLevel } from '../shared/types';
import { pickProfile } from '../shared/profiles';
import { createPRNG } from '../shared/prng';

export function buildWorkerPrelude(
  seedHex: string,
  level: ProtectionLevel,
  enabledModules: Record<string, boolean>
): string {
  if (level === 'off') return '';

  const root = createPRNG(seedHex);
  const navRng = root.subSeed('navigator');
  const hwcPool = [2, 4, 6, 8];
  const hwcTarget = navRng.subSeed('hwc').pick(hwcPool);
  const memTarget = navRng.subSeed('mem').pick([2, 4, 8]);
  const profile = pickProfile(navRng);
  const canvasSeed = root.subSeed('canvas').nextU32();
  const webglRng = root.subSeed('webgl').subSeed('params');
  const gpuPool = [
    ['NVIDIA Corporation', 'NVIDIA GeForce GTX 1660 Ti'],
    ['NVIDIA Corporation', 'NVIDIA GeForce RTX 3060'],
    ['Intel Inc.', 'Intel Iris Plus Graphics 640'],
    ['AMD', 'AMD Radeon RX 580'],
    ['Google Inc. (NVIDIA)', 'ANGLE (NVIDIA, NVIDIA GeForce GTX 1080 Direct3D11 vs_5_0 ps_5_0)'],
  ];
  const [gpuVendor, gpuRenderer] = webglRng.pick(gpuPool);
  const tzPool = [
    { zone: 'UTC', offsetMinutes: 0 },
    { zone: 'Europe/London', offsetMinutes: 0 },
    { zone: 'Europe/Berlin', offsetMinutes: -60 },
    { zone: 'America/New_York', offsetMinutes: 300 },
    { zone: 'America/Chicago', offsetMinutes: 360 },
    { zone: 'America/Los_Angeles', offsetMinutes: 480 },
    { zone: 'Asia/Tokyo', offsetMinutes: -540 },
  ];
  const tzTarget = root.subSeed('timezone').subSeed('tz').pick(tzPool);

  const cfg = JSON.stringify({
    level,
    enabledModules,
    hwcTarget,
    memTarget,
    profile,
    canvasSeed,
    gpuVendor,
    gpuRenderer,
    tzTarget,
    isStrict: level === 'strict',
  });

  return `(function(){
'use strict';
var C=${cfg};
var ntMap=new WeakMap();
var origTS=Function.prototype.toString;
var hookedTS=new Proxy(origTS,{apply:function(t,thisArg,args){if(typeof thisArg==='function'){var o=ntMap.get(thisArg);if(o!==undefined)return o;}return Reflect.apply(t,thisArg,args);}});
ntMap.set(hookedTS,'function toString() { [native code] }');
Object.defineProperty(Function.prototype,'toString',{value:hookedTS,writable:true,configurable:true,enumerable:false});
function hookMethod(proto,name,wrap){
  if(!proto)return;
  var d=Object.getOwnPropertyDescriptor(proto,name);
  if(!d||typeof d.value!=='function')return;
  var orig=d.value;
  var p=new Proxy(orig,{apply:function(t,ta,a){return wrap(t,ta,a);}});
  ntMap.set(p,'function '+(orig.name||name)+'() { [native code] }');
  Object.defineProperty(proto,name,{value:p,writable:d.writable!==false,configurable:d.configurable!==false,enumerable:d.enumerable===true});
}
function hookGetter(proto,name,fn){
  if(!proto)return;
  var d=Object.getOwnPropertyDescriptor(proto,name)||Object.getOwnPropertyDescriptor(Object.getPrototypeOf(proto)||{},name);
  var orig=d&&d.get;
  var base=orig||function(){return undefined;};
  var p=new Proxy(base,{apply:function(t,ta){return fn(orig,ta);}});
  ntMap.set(p,'function get '+name+'() { [native code] }');
  Object.defineProperty(proto,name,{get:p,set:d&&d.set,configurable:true,enumerable:d?d.enumerable!==false:true});
}
var np=typeof WorkerNavigator!=='undefined'?WorkerNavigator.prototype:(typeof self!=='undefined'&&self.navigator?Object.getPrototypeOf(self.navigator):null);
if(np&&C.enabledModules.navigator!==false){
  hookGetter(np,'hardwareConcurrency',function(orig,ta){var r=orig?orig.call(ta):8;return Math.min(r||8,C.hwcTarget);});
  if('deviceMemory' in np)hookGetter(np,'deviceMemory',function(){return C.memTarget;});
  hookGetter(np,'languages',function(){return Object.freeze(C.profile.languages.slice());});
  hookGetter(np,'language',function(){return C.profile.languages[0];});
  if(C.isStrict){
    hookGetter(np,'userAgent',function(){return C.profile.userAgent;});
    hookGetter(np,'platform',function(){return C.profile.platform;});
    hookGetter(np,'appVersion',function(){return C.profile.appVersion;});
  }
}
if(C.enabledModules.connection!==false){
  var netProto=typeof NetworkInformation!=='undefined'?NetworkInformation.prototype:null;
  var netVals={effectiveType:'4g',downlink:10,rtt:50,saveData:false,type:'wifi',onchange:null};
  if(netProto){
    Object.keys(netVals).forEach(function(k){
      if(k in netProto)hookGetter(netProto,k,function(){return netVals[k];});
    });
  }
}
if(C.enabledModules.timezone===true){
  if(typeof Date!=='undefined'&&Date.prototype){
    hookMethod(Date.prototype,'getTimezoneOffset',function(){return C.tzTarget.offsetMinutes;});
  }
  if(typeof Intl!=='undefined'&&typeof Intl.DateTimeFormat==='function'){
    var OrigDTF=Intl.DateTimeFormat;
    hookMethod(OrigDTF.prototype,'resolvedOptions',function(orig,ta){
      var o=orig.call(ta);
      return Object.assign({},o,{timeZone:C.tzTarget.zone});
    });
    var HookedDTF=new Proxy(OrigDTF,{construct:function(T,args,nt){
      var l=args[0],opts=args[1];
      var p=opts&&typeof opts==='object'?Object.assign({},opts,{timeZone:opts.timeZone!==undefined?opts.timeZone:C.tzTarget.zone}):{timeZone:C.tzTarget.zone};
      return Reflect.construct(T,[l,p],nt);
    }});
    ntMap.set(HookedDTF,'function DateTimeFormat() { [native code] }');
    Intl.DateTimeFormat=HookedDTF;
  }
}
if(C.enabledModules.timing!==false&&typeof performance!=='undefined'&&performance.now){
  var pp=Object.getPrototypeOf(performance);
  var lastP=0;
  hookMethod(pp,'now',function(orig,ta){var v=Math.floor(orig.call(ta)*10)/10;if(v<lastP)v=lastP;lastP=v;return v;});
  hookMethod(Date,'now',function(orig,ta){return Math.floor(orig.call(ta));});
}
if(C.enabledModules.canvas!==false&&typeof OffscreenCanvas!=='undefined'&&OffscreenCanvas.prototype.convertToBlob){
  hookMethod(OffscreenCanvas.prototype,'convertToBlob',function(orig,ta,args){
    var w=ta.width,h=ta.height;
    if(w<=0||h<=0)return orig.apply(ta,args);
    try{
      var ctx=ta.getContext('2d');
      if(!ctx)return orig.apply(ta,args);
      var img=ctx.getImageData(0,0,w,h);
      var data=new Uint8ClampedArray(img.data);
      var total=w*h,count=Math.max(1,Math.min(128,Math.floor(total*0.02)));
      var s=C.canvasSeed>>>0;
      for(var i=0;i<count;i++){s=(Math.imul(s,1664525)+1013904223)>>>0;var off=(s%total)*4;if(data[off+3]!==0)data[off]^=1;}
      var tmp=new OffscreenCanvas(w,h);
      tmp.getContext('2d').putImageData(new ImageData(data,w,h),0,0);
      return orig.apply(tmp,args);
    }catch(e){return orig.apply(ta,args);}
  });
}
if(C.enabledModules.webgl!==false){
  [typeof WebGLRenderingContext!=='undefined'?WebGLRenderingContext.prototype:null,typeof WebGL2RenderingContext!=='undefined'?WebGL2RenderingContext.prototype:null].forEach(function(wp){
    if(!wp)return;
    hookMethod(wp,'getParameter',function(orig,ta,args){
      if(args[0]===0x9245)return C.isStrict?'':C.gpuVendor;
      if(args[0]===0x9246)return C.isStrict?'':C.gpuRenderer;
      return orig.apply(ta,args);
    });
  });
}
})();`;
}
