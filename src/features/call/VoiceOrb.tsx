"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";

interface Props {
  /** Loudness of each side, 0..1. Called every frame, so it must be cheap. */
  levels: () => { mic: number; agent: number };
  active: boolean;
  className?: string;
}

// Classic 3D simplex noise (Ashima Arts / Ian McEwan, MIT) used to displace the sphere's surface.
const NOISE = /* glsl */ `
vec3 mod289(vec3 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 mod289(vec4 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 permute(vec4 x){return mod289(((x*34.0)+1.0)*x);}
vec4 taylorInvSqrt(vec4 r){return 1.79284291400159-0.85373472095314*r;}
float snoise(vec3 v){
  const vec2 C=vec2(1.0/6.0,1.0/3.0);const vec4 D=vec4(0.0,0.5,1.0,2.0);
  vec3 i=floor(v+dot(v,C.yyy));vec3 x0=v-i+dot(i,C.xxx);
  vec3 g=step(x0.yzx,x0.xyz);vec3 l=1.0-g;vec3 i1=min(g.xyz,l.zxy);vec3 i2=max(g.xyz,l.zxy);
  vec3 x1=x0-i1+C.xxx;vec3 x2=x0-i2+C.yyy;vec3 x3=x0-D.yyy;
  i=mod289(i);
  vec4 p=permute(permute(permute(i.z+vec4(0.0,i1.z,i2.z,1.0))+i.y+vec4(0.0,i1.y,i2.y,1.0))+i.x+vec4(0.0,i1.x,i2.x,1.0));
  float n_=0.142857142857;vec3 ns=n_*D.wyz-D.xzx;
  vec4 j=p-49.0*floor(p*ns.z*ns.z);vec4 x_=floor(j*ns.z);vec4 y_=floor(j-7.0*x_);
  vec4 x=x_*ns.x+ns.yyyy;vec4 y=y_*ns.x+ns.yyyy;vec4 h=1.0-abs(x)-abs(y);
  vec4 b0=vec4(x.xy,y.xy);vec4 b1=vec4(x.zw,y.zw);
  vec4 s0=floor(b0)*2.0+1.0;vec4 s1=floor(b1)*2.0+1.0;vec4 sh=-step(h,vec4(0.0));
  vec4 a0=b0.xzyw+s0.xzyw*sh.xxyy;vec4 a1=b1.xzyw+s1.xzyw*sh.zzww;
  vec3 p0=vec3(a0.xy,h.x);vec3 p1=vec3(a0.zw,h.y);vec3 p2=vec3(a1.xy,h.z);vec3 p3=vec3(a1.zw,h.w);
  vec4 norm=taylorInvSqrt(vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3)));
  p0*=norm.x;p1*=norm.y;p2*=norm.z;p3*=norm.w;
  vec4 m=max(0.6-vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)),0.0);m=m*m;
  return 42.0*dot(m*m,vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3)));
}`;

const VERTEX = /* glsl */ `
uniform float uTime; uniform float uAgent; uniform float uMic;
varying vec3 vNormal; varying vec3 vView; varying float vWave;
${NOISE}
void main(){
  float energy = 0.10 + uAgent * 0.42 + uMic * 0.18;
  float slow = snoise(normal * 1.3 + uTime * 0.22);
  float fast = snoise(normal * 3.4 + uTime * (0.6 + uAgent * 1.6)) * (0.25 + uAgent * 0.9);
  vWave = slow + fast * 0.5;
  vec3 displaced = position + normal * vWave * energy;
  vec4 mv = modelViewMatrix * vec4(displaced, 1.0);
  vNormal = normalize(normalMatrix * normal);
  vView = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}`;

const FRAGMENT = /* glsl */ `
uniform float uAgent; uniform float uMic; uniform float uActive;
varying vec3 vNormal; varying vec3 vView; varying float vWave;
void main(){
  vec3 deep = vec3(0.16, 0.18, 0.52);
  vec3 violet = vec3(0.42, 0.33, 0.96);
  vec3 cyan = vec3(0.20, 0.78, 0.92);
  vec3 warm = vec3(1.00, 0.72, 0.52);
  float t = clamp(vWave * 0.5 + 0.5, 0.0, 1.0);
  vec3 color = mix(deep, violet, smoothstep(0.15, 0.6, t));
  color = mix(color, cyan, smoothstep(0.5, 0.95, t) * (0.55 + uAgent * 0.45));
  color = mix(color, warm, uMic * 0.55 * smoothstep(0.3, 0.9, t));
  float fresnel = pow(1.0 - max(dot(vNormal, vView), 0.0), 2.4);
  color += fresnel * mix(vec3(0.55, 0.62, 1.0), vec3(0.75, 0.95, 1.0), uAgent) * (0.55 + uActive * 0.35);
  float light = 0.82 + 0.22 * dot(vNormal, normalize(vec3(0.4, 0.8, 0.6)));
  gl_FragColor = vec4(color * light, 1.0);
}`;

/**
 * The hero's 3D element: a displaced sphere rendered with three.js that moves with the call's
 * audio - it swells when the agent speaks and warms in colour when the caller does.
 */
export function VoiceOrb({ levels, active, className }: Props) {
  const mountRef = useRef<HTMLDivElement>(null);
  const levelsRef = useRef(levels);
  const activeRef = useRef(active);

  useEffect(() => {
    levelsRef.current = levels;
    activeRef.current = active;
  }, [levels, active]);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
    } catch {
      // No WebGL (old device, blocked GPU): show the CSS orb instead of an empty space.
      mount.dataset.fallback = "true";
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setClearColor(0x000000, 0);
    mount.appendChild(renderer.domElement);
    renderer.domElement.setAttribute("aria-hidden", "true");

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 20);
    camera.position.set(0, 0, 4.6);

    const uniforms = { uTime: { value: 0 }, uAgent: { value: 0 }, uMic: { value: 0 }, uActive: { value: 0 } };
    const geometry = new THREE.IcosahedronGeometry(1.15, 48);
    const material = new THREE.ShaderMaterial({ uniforms, vertexShader: VERTEX, fragmentShader: FRAGMENT });
    const orb = new THREE.Mesh(geometry, material);
    scene.add(orb);

    const resize = () => {
      const size = Math.max(1, Math.min(mount.clientWidth, mount.clientHeight));
      renderer.setSize(size, size, false);
      renderer.domElement.style.width = renderer.domElement.style.height = `${size}px`;
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(mount);

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const speed = reducedMotion ? 0.25 : 1;
    let frame = 0;
    let last = performance.now();
    let agent = 0;
    let mic = 0;
    let activeLevel = 0;

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const target = levelsRef.current();
      // Smooth the raw loudness so the surface breathes instead of flickering.
      agent += (target.agent - agent) * Math.min(1, dt * 10);
      mic += (target.mic - mic) * Math.min(1, dt * 10);
      activeLevel += ((activeRef.current ? 1 : 0) - activeLevel) * Math.min(1, dt * 3);
      uniforms.uTime.value += dt * speed * (1 + agent * 1.5);
      uniforms.uAgent.value = agent;
      uniforms.uMic.value = mic;
      uniforms.uActive.value = activeLevel;
      orb.rotation.y += dt * 0.12 * speed;
      orb.rotation.x = Math.sin(uniforms.uTime.value * 0.2) * 0.12;
      orb.scale.setScalar(1 + agent * 0.08 + activeLevel * 0.03);
      renderer.render(scene, camera);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      geometry.dispose();
      material.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, []);

  return (
    <div ref={mountRef} className={`group grid place-items-center ${className ?? ""}`}>
      <div className="orb-fallback hidden h-3/4 w-3/4 rounded-full group-data-[fallback=true]:block" aria-hidden="true" />
    </div>
  );
}
