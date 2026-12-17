// The authored palette is sRGB. Convert it before mixing with linear HDR buffers.
const shadowVert = /* glsl */ `
#include <shadowmap_pars_vertex>
void projectShadow(vec3 point,vec3 n){
#if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
    vDirectionalShadowCoord[0]=directionalShadowMatrix[0]*vec4(point+n*directionalLightShadows[0].shadowNormalBias,1.);
#endif
}`

const shadowFrag = /* glsl */ `
#include <common>
#include <packing>
#include <shadowmap_pars_fragment>
float sunVisibility(){
#if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
    DirectionalLightShadow s=directionalLightShadows[0];
    if(s.shadowIntensity>0.) return getShadow(directionalShadowMap[0],s.shadowMapSize,s.shadowIntensity,
        s.shadowBias,s.shadowRadius,vDirectionalShadowCoord[0]);
#endif
    return 1.;
}`


const env = /* glsl */ `
#ifndef ECONOMY
#define ECONOMY 0
#endif
uniform sampler2D roadTex;
uniform sampler2D clouds;
uniform float clock, storm, flash, lamp, prop;
uniform vec3 aimDir, flare, muzzle, flashColor;
vec3 linearize(vec3 c){return max(c,vec3(0.))*max(c,vec3(0.));}
varying vec3 wp;
float sq(float a){return a*a;}
float hash(vec2 p){return fract(sin(dot(p,vec2(125.73,378.54)))*43758.54);}
vec3 mist(vec3 col,float d) {
    vec3 dir=normalize(wp-cameraPosition);
    float back=pow(max(0.,-dir.z),5.);
    float haze=mix(.017,.031,back)*min(1.,24./max(wp.y,1.));
    float depth=1.-exp(-d*haze);
    vec3 fog=mix(vec3(.028,.062,.118),vec3(.048,.21,.34),back);
    fog+=vec3(.036,.068,.09)*smoothstep(4.,34.,d);
    // Low-lying monsoon street mist infused with nearby alternating neon
    float low=exp(-abs(wp.y-.85)*.48);
    float side=sign(wp.x);
    vec3 neonMist=mod(floor((wp.z+3.75)/7.5)+step(0.,side),2.)==0.?vec3(.035,.16,.23):vec3(.16,.028,.082);
    fog+=mix(vec3(.028,.12,.18),neonMist,.42)*low;
    // Warm amber smoke scatter near burning wrecks
    float wreckGlow=1./(1.+dot(wp.xz-vec2(4.95,5.3),wp.xz-vec2(4.95,5.3))*.02)
                   +1./(1.+dot(wp.xz-vec2(-5.65,-7.),wp.xz-vec2(-5.65,-7.))*.016);
    fog+=vec3(.15,.055,.014)*wreckGlow*low;
    // Active flare illuminates surrounding street mist without washing out near-camera view
    float flareDist=dot(wp-flare,wp-flare);
    fog+=vec3(.19,.068,.014)/(1.+flareDist*.09);
    fog+=storm*vec3(.34,.58,.72);
    return mix(col,fog,depth*.9);
}
vec3 torch(vec3 ray,float d){
    float spot=max(0.,dot(ray,aimDir));
    float inner=smoothstep(.945,.996,spot);
    float outer=smoothstep(.86,.975,spot)*.45;
    float local=prop*.06+lamp*(inner*1.12+outer);
    return vec3(.82,.97,1.05)*local/(1.+.013*d*d)+flash*flashColor*1.18/(1.+dot(wp-muzzle,wp-muzzle)*.55);
}
`
export const cityVert = /* glsl */ `
${shadowVert}
attribute vec3 tint;
varying vec3 localPos;
varying float wound;
varying float threat;
attribute float emit;
varying vec3 wp,wn,paint;
varying float lit;
void main(){
    mat4 tr=modelMatrix;
    #ifdef USE_INSTANCING
      tr*=instanceMatrix;
    #endif
    wp=(tr*vec4(position,1.)).xyz;
    localPos=position;
    mat3 basis=mat3(tr);
    wn=normalize(basis*(normal/vec3(dot(basis[0],basis[0]),dot(basis[1],basis[1]),dot(basis[2],basis[2]))));
    projectShadow(wp,wn);
    wound=0.;
    threat=0.;
    paint=tint;
    #ifdef USE_INSTANCING_COLOR
      paint*=instanceColor;
      #ifdef HANTU
        wound=max(instanceColor.r-1.25,0.)*.4;
        threat=floor(instanceColor.b/3.);
        paint.b=tint.b*(instanceColor.b-3.*threat);
      #endif
    #endif
    lit=emit;
    gl_Position=projectionMatrix*viewMatrix*vec4(wp,1.);
}`
export const cityFrag =
  env +
  /* glsl */ `
${shadowFrag}
varying vec3 wn,paint,localPos;
varying float wound;
varying float threat;
uniform float injury;
varying float lit;
uniform float skyline;
#ifdef PLAYER
uniform float coatFade;
#endif
vec3 pool(vec3 p,vec3 rgb,float r,vec3 n) {
    vec3 v=p-wp;
    return rgb*(.14+.86*max(0.,dot(n,normalize(v))))/(1.+dot(v,v)*r);
}
void main(){
    #ifdef PLAYER
    // The same screen-space mask across all joints keeps gaps open even
    // where several layers of the coat and backpack overlap.
    float grain=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.00583))));
    if(grain<coatFade) discard;
    #endif
    vec3 ray=wp-cameraPosition;
    float d=length(ray); ray/=d;
    if(skyline>.5){
       vec2 grid=vec2((wp.x+wp.z)*1.11,wp.y*.75);
       vec2 f=fract(grid);
       float seed=hash(floor(grid));
       float flickerWin=.85+.15*sin(clock*2.4+seed*30.);
       float windows=step(.71,seed)*step(.38,f.y)*step(.24,f.x)*flickerWin;
       vec3 winCol=mix(vec3(.88,.58,.26),vec3(.22,.62,.78),step(.84,seed));
       winCol=mix(winCol,vec3(.95,.22,.46),step(.95,seed));
       vec3 c=vec3(.026,.058,.11)+windows*winCol;
       c+=vec3(.02,.048,.064)*wn.z;
       // Distant tower rim light during lightning flashes
       c+=storm*vec3(.14,.28,.38)*max(0.,wn.y*.5+.5);
       gl_FragColor=vec4(linearize(mix(c,vec3(.086,.24,.39)+storm*.36,clamp((d-22.)/83.,.08,.96))),1.);
       return;
    }
    vec3 n=normalize(wn);
    if(!gl_FrontFacing)n=-n;
    vec3 key=normalize(vec3(-12.,34.,-23.));
    float visible=sunVisibility();
    float light=visible*max(0.,dot(n,key));
    vec2 coords=wp.xz*.16+wp.yy*vec2(.037,.137);
    #if defined(HANTU) || defined(SURVIVOR)
      coords=localPos.xy*vec2(2.1,.74)+localPos.z*vec2(.68,.7);
    #endif
    if(prop>.5) coords=localPos.xz*1.5+localPos.y*vec2(.1,1.);
    vec3 tex=texture2D(roadTex,coords).rgb;
    float grit=tex.r*.58+tex.b*.4+.48;
    vec3 hue=vec3(.104,.144,.22)+vec3(.2,.38,.56)*light;
    float z=mod(wp.z+3.75,7.5)-3.75;
    float side=sign(wp.x);
    vec3 neon=mod(floor((wp.z+3.75)/7.5)+step(0.,side),2.)==0.?vec3(.1,.99,1.16):vec3(1.06,.04,.26);
    hue+=pool(vec3(side*7.,4.,wp.z-z),neon*1.45,.135,n);
    #if !ECONOMY
    hue+=pool(vec3(-3.2,3.,wp.z-z),vec3(.06,.5,.72),.125,n);
    #endif
    float flicker=.86+.095*sin(clock*18.)+.065*cos(clock*29.);
    vec3 fire=vec3(2.05,.62,.105)*flicker;
    hue+=pool(vec3(4.95,1.65,5.3),fire,.18,n);
    hue+=pool(vec3(-5.65,2.,-7.),fire,.09,n);
    #if !ECONOMY
    hue+=pool(vec3(-4.,1.6,29.),fire,.16,n);
    #endif
    hue+=pool(flare,fire*2.1,.19,n);
    hue+=torch(ray,d);
    vec3 pole=vec3(side*6.31,7.36,15.*floor((wp.z+10.8)/15.)-3.3);
    hue+=pool(pole,vec3(.46,.8,1.3),.16,n);
    hue+=storm*(.15+light*1.75)*vec3(.75,.92,1.25);
    float edge=pow(1.-abs(dot(ray,n)),3.);
    vec3 col=paint*hue*grit;
    col+=edge*(vec3(.085,.22,.27)+hue*.22)*(.62+tex.r);
    // Wet rain-slicked clearcoat specular + animated vertical rainwater streaks on walls
    float verticalMask=1.-abs(n.y);
    float rainRun=0.;
    #if !ECONOMY
    if(prop<.5){
      float streakU=floor((wp.x+wp.z)*5.5);
      float streakSeed=hash(vec2(streakU,floor(wp.y*.35)));
      float streakFlow=fract(wp.y*.38+clock*(.55+.4*streakSeed)+streakSeed*7.);
      rainRun=smoothstep(.76,.97,streakFlow)*smoothstep(.35,.9,tex.b)*verticalMask*step(.45,streakSeed);
    }
    #endif
    vec3 wetWallN=normalize(n+vec3(0.,rainRun*.18,0.)+.06*(tex-.5));
    float spec=pow(max(0.,dot(reflect(ray,wetWallN),normalize(vec3(.37,.65,-.8)))),20.);
    col+=spec*(vec3(.14,.38,.48)+neon*.16+storm*vec3(.32,.48,.6));
    col+=rainRun*(vec3(.12,.28,.36)+neon*.24)*(0.5+edge*1.3);
    // Ground bounce reflection glow near flooded road on lower 2.4m of walls & vehicles
    float floodBounce=exp(-max(0.,wp.y)*.82)*max(0.,-n.y*.5+.5);
    col+=floodBounce*(neon*.22+vec3(.04,.14,.22)+storm*vec3(.16,.28,.36));
    if(prop>.5)col+=paint*vec3(.42,.38,.37)+edge*vec3(.32,.19,.18)+spec*vec3(.24,.36,.44);
    #if defined(HANTU) || defined(SURVIVOR)
      float rim=pow(max(0.,1.-abs(dot(n,ray))),2.);
      vec3 edgeTint=mix(vec3(.12,.84,1.24),vec3(1.22,.18,.12),smoothstep(-.26,.52,n.x));
      vec3 wetN=normalize(n+.16*(tex-.5));
      float sheen=pow(max(0.,dot(reflect(ray,wetN),key)),28.);
      float bead=smoothstep(.65,.82,tex.r);
      #ifdef HANTU
        col=paint*(hue*.74+vec3(.24,.26,.38))*grit;
        col+=rim*edgeTint*.92+sheen*vec3(.62,.92,1.1);
        col+=wound*vec3(1.65,.52,.26);
        if(threat>.5){
          vec3 warning=threat>1.5 ? vec3(1.85,.82,.16) : vec3(1.05,.05,.15);
          float pulseWave=pow(max(0.,sin(wp.y*22.-clock*26.)),3.);
          col+=warning*(.18+rim*1.45+.34*pulseWave);
        }
      #else
        col=paint*(hue*.54+vec3(.8,.68,.56))*grit;
        col+=rim*edgeTint*.86+sheen*vec3(.8,.92,1.1);
        col+=injury*vec3(1.05,.1,.045);
      #endif
      col+=bead*(.1+rim*.58+light*.34);
    #endif
    col=mix(col,paint*(1.8+.28*tex.r),lit);
    if(prop<.5)col=mist(col,d*(1.-lit*.82));
    gl_FragColor=vec4(linearize(col),1.);
}`
export const worldVert = /* glsl */ `
${shadowVert}
varying vec3 wp;
varying vec2 vUv;
void main(){
   vUv=uv;
   wp=(modelMatrix*vec4(position,1.)).xyz;
   projectShadow(wp,vec3(0.,1.,0.));
   gl_Position=projectionMatrix*viewMatrix*vec4(wp,1.);
}`
export const skyFrag =
  env +
  /* glsl */ `
void main(){
   vec3 r=normalize(wp-cameraPosition);
   vec2 uv=r.xz/(.24+abs(r.y))*.34+vec2(clock*.0038,-clock*.0014);
   float c=texture2D(clouds,uv).r;
   float swirl=texture2D(clouds,uv*2.35+c*.15+vec2(-clock*.005,clock*.002)).r;
   float detail=texture2D(clouds,uv*5.1-swirl*.12).r;
   float cloudMass=clamp(c*.85+swirl*.58+detail*.18,0.,1.5);
   float hot=pow(max(0.,dot(r,normalize(vec3(-.09,.33,-1.)))),11.);
   vec3 base=mix(vec3(.01,.026,.076),vec3(.048,.195,.305),1.-abs(r.y));
   // Warm-magenta and cyan urban pollution bounce near the low skyline horizon
   float horizon=exp(-abs(r.y)*5.4);
   float eastWest=smoothstep(-.6,.6,r.x);
   base+=horizon*mix(vec3(.045,.13,.2),vec3(.11,.032,.095),eastWest*.55);
   base+=vec3(.16,.34,.45)*hot;
   // Sheet lightning veins glowing inside the storm clouds
   float cloudVein=smoothstep(.58,.92,swirl*c*1.45);
   base+=storm*vec3(.65,.86,1.08)*(.32+hot*.9+cloudVein*1.15);
   base*=.28+pow(max(0.,cloudMass),1.9)*.82;
   base+=vec3(.035,.095,.135)*exp(-abs(r.y)*4.1);
   gl_FragColor=vec4(linearize(base),1.);
}`
export const waterFrag =
  env +
  /* glsl */ `
${shadowFrag}
uniform sampler2D mirror;
uniform vec2 res;
uniform vec4 ripples[4]; // x, z, age (0..1), maxRadius
// GGX distribution and Smith masking for the local lights on the flood water.
float gloss(vec3 v,vec3 n,float rough,vec3 source){
    vec3 l=source-wp;
    float dist2=dot(l,l);
    l=normalize(l);
    vec3 h=normalize(l+v);
    float nv=max(.001,dot(n,v)),nl=max(.0,dot(n,l));
    float nh=max(.0,dot(n,h)),vh=max(.0,dot(v,h));
    float a2=sq(sq(rough)),k=sq(rough+1.)*.125;
    float D=a2/(3.14159*sq(nh*nh*(a2-1.)+1.));
    float F=.022+.978*pow(1.-vh,5.);
    float V=.25/(mix(nv,1.,k)*mix(nl,1.,k));
    return min(1.65,D*V*F*nl/(1.+dist2*.048));
}
// A raindrop starts with a crown and sends a fading normal wave across the puddle.
vec3 splash(vec2 p){
    vec2 cell=floor(p);
    float seed=hash(cell);
    float phase=fract(clock*(1.42+.84*seed)+seed*15.);
    vec2 delta=fract(p)-.25-.5*vec2(seed,hash(cell+27.));
    float r=length(delta);
    float front=r-.26*phase;
    float ring=(1.-smoothstep(0.,.02,abs(front)))*sq(1.-phase);
    float innerRing=(1.-smoothstep(0.,.016,abs(front+.055)))*sq(1.-phase)*.45;
    float crown=(1.-smoothstep(.0,.052,r))*(1.-smoothstep(0.,.17,phase));
    return vec3(delta/(r+.001)*(ring+innerRing)*sign(front),ring*.36+innerRing*.2+crown*1.15);
}
void main(){
    vec3 ray=wp-cameraPosition;
    float d=length(ray);ray/=d;
    vec2 uv=gl_FragCoord.xy/res;
    vec2 p=wp.xz;
    vec3 tex=texture2D(roadTex,p*.125).rgb;
    vec3 aggregate=texture2D(roadTex,p*.42+vec2(.2,.7)).rgb;
    float trough=1.-smoothstep(.2,.85,abs(mod(abs(p.x)+.52,3.4)-1.7));
    float wet=smoothstep(.3,.57,.58*tex.b+.42*texture2D(clouds,p*.045).r+trough*.14);
    float rough=mix(.58,.085,wet);
    // Dual-layer wind-pushed sheet flow over the flooded avenue
    float wave=texture2D(roadTex,p*.26+clock*vec2(.032,-.24)).g;
    float wave2=texture2D(roadTex,p*.52+clock*vec2(-.045,-.36)).b;
    vec3 rip=splash(p*1.55);
    #if !ECONOMY
      rip+=splash(p.yx*2.85+.37)*.9;
      rip+=splash(p*4.4+vec2(.61,.19))*.55;
    #endif
    rip*=1.-smoothstep(3.5,24.,d);

    // Dynamic world-space shockwave ripples (impacts, dodge wakes, kilat strikes)
    vec2 dynSlope=vec2(0.);
    float dynFoam=0.;
    for(int i=0;i<4;i++){
      vec4 rp=ripples[i];
      if(rp.z>.001 && rp.z<1.){
        vec2 dv=p-rp.xy;
        float dist=length(dv);
        float targetR=rp.w*rp.z;
        float band=abs(dist-targetR);
        float w=max(.14,rp.w*.14);
        float fade=sq(1.-rp.z);
        float crest=(1.-smoothstep(0.,w,band))*fade;
        dynSlope+=(dv/(dist+.001))*crest*sign(dist-targetR)*.42;
        dynFoam+=crest*(.7+wet*.6);
      }
    }

    float b=(wave-.5)*.024+(wave2-.5)*.015+(tex.g-.5)*.032;
    vec2 slope=vec2(aggregate.r-.5,tex.r-.5)*(.032+.21*rough)+vec2(b*.62,b)+rip.xy*.145+dynSlope;
    vec2 offset=slope*vec2(.18,.65);
    vec2 ruv=clamp(vec2(uv.x,1.-uv.y)+offset/max(1.,d*.092),vec2(.002),vec2(.998));
    #if ECONOMY
    vec3 reflection=texture2D(mirror,ruv).rgb;
    #else
    // Anisotropic wet-road reflection blur with subtle chromatic edge shimmer
    vec2 blur=vec2(.0035,.029)*rough;
    vec3 reflection=texture2D(mirror,ruv).rgb*.42;
    vec3 rUp=texture2D(mirror,clamp(ruv+blur,vec2(.002),vec2(.998))).rgb;
    vec3 rDn=texture2D(mirror,clamp(ruv-blur,vec2(.002),vec2(.998))).rgb;
    reflection+=(rUp+rDn)*.29;
    #endif
    vec3 n=normalize(vec3(slope.x,1.,slope.y));
    float fres=.038+.962*pow(1.-clamp(dot(n,-ray),0.,1.),5.);
    float lane=step(abs(abs(p.x)-.11),.051)+step(abs(abs(p.x)-6.86),.074);
    lane+=step(abs(abs(p.x)-3.56),.063)*step(2.,mod(p.y,5.));
    lane+=step(abs(mod(p.x,1.)-.5),.32)*step(abs(mod(p.y+4.,35.)-17.),1.55)*step(abs(p.x),6.69);
    lane*=smoothstep(.31,.62,aggregate.r*.56+tex.r*.44);
    float vis=sunVisibility();
    vec3 pole=vec3(sign(p.x)*6.31,7.36,15.*floor((p.y+10.8)/15.)-3.3);
    float pool=1.-smoothstep(.3,3.5,length(p-pole.xz));
    vec3 asphalt=vec3(.06,.098,.154)+vec3(.25,.27,.23)*lane;
    asphalt*=.36+tex.r*.68+aggregate.r*.61;
    asphalt*=1.-.42*wet;
    asphalt+=torch(ray,d)*(.28+.34*lane)+pool*vec3(.09,.165,.22);
    asphalt+=storm*vec3(.31,.48,.64);
    vec3 col=linearize(asphalt)*(.3+.7*vis);
    col+=reflection*(.065+.28*wet+.62*fres)*(.54+tex.r*.92)*(.64+.36*vis);
    #if !ECONOMY
    float r=max(.16,rough);
    float flicker=.88+.12*sin(clock*19.);
    col+=vec3(1.85,.28,.045)*flicker*(gloss(-ray,n,r,vec3(4.95,1.65,5.3))+gloss(-ray,n,r,vec3(-5.65,2.,-7.)));
    col+=vec3(1.2,.16,.02)*gloss(-ray,n,r,flare);
    col+=vec3(.42,.88,1.45)*gloss(-ray,n,r,pole);
    // Shophouse neon specular columns shimmering on wet ruts
    float nz=mod(p.y+3.75,7.5)-3.75;
    float nSide=sign(p.x);
    vec3 neonCol=mod(floor((p.y+3.75)/7.5)+step(0.,nSide),2.)==0.?vec3(.08,.95,1.25):vec3(1.25,.06,.32);
    col+=neonCol*.65*gloss(-ray,n,r,vec3(nSide*7.8,4.,p.y-nz));
    col+=flash*flashColor*1.25*gloss(-ray,n,r,muzzle);
    #endif
    col+=vec3(.1,.24,.34)*rip.z*(.3+wet+storm*1.2);
    col+=vec3(.28,.82,1.15)*dynFoam*(.45+wet*.7+storm*.5);
    gl_FragColor=vec4(mix(col,linearize(mist(sqrt(max(col,vec3(0.))),d)),.25),1.);
}`
export const rainVert = /* glsl */ `
uniform float clock;
attribute float seed;
varying float alpha;
varying vec3 wp;
void main(){
    vec3 p=position;
    float gust=sin(clock*.75)*.085+sin(clock*1.9)*.035;
    float slantX=.29+gust;
    float fall=clock*(17.+6.5*seed);
    float span=seed<.25?15.:seed<.76?36.:64.;
    p.y-=fall; p.x-=fall*slantX; p.z-=fall*.049;
    vec3 extent=vec3(span,18.,span);
    vec3 local=mod(p-cameraPosition,extent)-extent*.5;
    float f=(.26+.54*fract(seed*13.41))*min(1.,span/28.);
    local+=vec3(slantX,1.,.049)*uv.y*f;
    float d=length(local);
    alpha=(.075+.12*seed)*uv.y*smoothstep(.7,2.8,d)*(1.-smoothstep(.36,.54,d/span));
    wp=local+cameraPosition;
    gl_Position=projectionMatrix*viewMatrix*vec4(wp,1.);
}`
export const rainFrag = /* glsl */ `
varying float alpha;
varying vec3 wp;
uniform float storm, lamp, flash;
uniform vec3 aimDir, flare, muzzle, flashColor;
void main(){
    vec2 delta=vec2(abs(wp.x)-6.31,mod(wp.z+10.8,15.)-7.5);
    float pool=1.-smoothstep(.0,3.6,length(delta));
    // Neon flank color catching rain streaks near shophouses
    float side=sign(wp.x);
    vec3 neon=mod(floor((wp.z+3.75)/7.5)+step(0.,side),2.)==0.?vec3(.18,.95,1.15):vec3(1.15,.16,.38);
    float flank=smoothstep(4.2,9.2,abs(wp.x))*smoothstep(9.,2.5,wp.y);
    // Raindrops glistening inside the player's flashlight cone
    vec3 toDrop=wp-cameraPosition;
    float dist=length(toDrop);
    float beam=lamp*smoothstep(.905,.99,dot(toDrop/max(.001,dist),aimDir))/(1.+.022*dist*dist);
    // Warm amber catchlight around burning wrecks and active flare
    float fireLight=1./(1.+dot(wp-vec3(4.95,1.8,5.3),wp-vec3(4.95,1.8,5.3))*.08)
                   +1./(1.+dot(wp-vec3(-5.65,2.2,-7.),wp-vec3(-5.65,2.2,-7.))*.06);
    float flareLight=1.6/(1.+dot(wp-flare,wp-flare)*.12);
    float muzzleLight=flash/(1.+dot(wp-muzzle,wp-muzzle)*.35);
    vec3 col=vec3(.34,.66,.98)+vec3(.6,.82,1.)*(storm*1.25+pool*1.1);
    col+=neon*flank*.75;
    col+=vec3(.95,1.08,1.2)*beam*1.65;
    col+=vec3(1.35,.55,.14)*(fireLight+flareLight);
    col+=flashColor*muzzleLight*1.2;
    float boostAlpha=min(.92,alpha*(1.+pool*.5+beam*1.4+flareLight*.7+storm*.5));
    gl_FragColor=vec4(col,boostAlpha);
}`
