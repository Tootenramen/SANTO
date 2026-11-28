// ===== the wave of design #1: a pearl liquid surface drawn here by our own shader (no video, nothing fetched) =====
// Decoration only. Without WebGL the screen is the same screen without it; with reduced motion it is one still frame.
const WAVE_FS = `precision highp float;uniform vec2 R;uniform float T;
float H(vec2 p){float h=0.;h+=.20*sin(p.x*1.15+T*.55+sin(p.y*.7+T*.21));h+=.13*sin(p.y*1.7-T*.7+p.x*.55);h+=.075*sin((p.x+p.y)*2.2+T*.9);h+=.035*sin((p.x*.8-p.y)*3.6-T*1.1);return h;}
float rnd(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}
vec3 spec(float x){return .5+.5*cos(6.2831*(x+vec3(0.,.33,.67)));}
void main(){vec2 uv=(gl_FragCoord.xy-.5*R)/R.y;float asp=R.x/R.y;
vec3 ro=vec3(0.,.92,0.);vec3 rd=normalize(vec3(uv.x*min(1.,2.6/asp)*1.25,uv.y*.62-.13,1.));
if(rd.y>.06){gl_FragColor=vec4(0.);return;}
float t=.6,pt=.6,pd=1.,hit=-1.;for(int i=0;i<96;i++){vec3 p=ro+rd*t;float d=p.y-H(p.xz);if(d<0.){hit=pt+(t-pt)*pd/(pd-d);break;}pt=t;pd=d;t+=.035+t*.028;if(t>16.)break;}
if(hit<0.){gl_FragColor=vec4(0.);return;}
vec3 p=ro+rd*hit;float e=.012+hit*.004;vec3 n=normalize(vec3(H(p.xz-vec2(e,0.))-H(p.xz+vec2(e,0.)),2.*e,H(p.xz-vec2(0.,e))-H(p.xz+vec2(0.,e))));
float fr=pow(1.-max(dot(n,-rd),0.),3.);vec3 l=normalize(vec3(-.55,.62,.35));float dif=max(dot(n,l),0.);
float sp=pow(max(dot(reflect(rd,n),l),0.),18.);
vec3 base=mix(vec3(.17,.19,.25),vec3(.50,.54,.62),dif);vec3 col=mix(base,vec3(.90,.93,.98),clamp(fr*.95+sp*.7,0.,1.));
float band=exp(-pow((p.x+.35*sin(p.z*1.1+T*.35)+.35-.10*p.z)*2.6,2.));
col=mix(col,spec(p.x*.55+p.z*.16+n.x*1.4-T*.05)*.62+.40,band*.72);
col+=vec3(.20,.04,.13)*exp(-pow((p.x-1.9)*1.3,2.))*.8;
col+=(rnd(gl_FragCoord.xy)-.5)*.09*smoothstep(4.5,1.,hit);
float far=smoothstep(3.5,12.,hit);col=mix(col,vec3(.66,.70,.78),far*.35);
float a=1.-smoothstep(7.,14.,hit);gl_FragColor=vec4(col*a,a);}`;
function wave() {
  const cv = h("canvas", { class: "wave", "aria-hidden": "true" });
  const gl = cv.getContext("webgl", { premultipliedAlpha: true, antialias: false });
  if (!gl) return cv;
  const compile = (type, code) => { const s = gl.createShader(type); gl.shaderSource(s, code); gl.compileShader(s); return s; };
  const prog = gl.createProgram();
  gl.attachShader(prog, compile(gl.VERTEX_SHADER, "attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}"));
  gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, WAVE_FS));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return cv;
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const at = gl.getAttribLocation(prog, "a");
  gl.enableVertexAttribArray(at);
  gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
  const uR = gl.getUniformLocation(prog, "R"), uT = gl.getUniformLocation(prog, "T");
  const still = wantsStill();
  let drawn = 0, seen = false;
  const draw = (ms) => {
    const s = Math.min(window.devicePixelRatio || 1, 1.25) * 0.8, w = Math.round(cv.clientWidth * s), ht = Math.round(cv.clientHeight * s);
    if (!w || !ht) return false;
    if (cv.width !== w || cv.height !== ht) { cv.width = w; cv.height = ht; gl.viewport(0, 0, w, ht); }
    gl.uniform2f(uR, w, ht); gl.uniform1f(uT, ms / 1000); gl.drawArrays(gl.TRIANGLES, 0, 3);
    return true;
  };
  const loop = (ms) => {
    if (cv.isConnected) seen = true; else if (seen) return; // signed out: the screen is gone, so the loop ends
    if (!document.hidden && ms - drawn > 32 && draw(still ? 3000 : ms)) drawn = ms; // about 30 frames a second
    if (!still || !drawn) requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  if (still) window.addEventListener("resize", () => draw(3000));
  return cv;
}
