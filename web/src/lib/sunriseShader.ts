// The sunrise on the log in and sign-up screens, drawn live as thousands of points of light (WebGL). The picture is the
// old Vietnamese image "minh châu xuất hải": a bright pearl coming up out of the sea. The sun, foam and dark sky use the
// logo's own colors (clay, cream and ink). The water is the one cool color, so it reads as a sea right away.
// Drawn by components/Sunrise.tsx.
//
// Every point carries a = (x, y, kind):
//   0 the sky, sun, clouds and headland, on a flat grid
//   1 the sea and beach, in rows from the shore to the horizon, so the waves really move up and down
//   2 the sailboat, which rides the waves
//   3 the gulls: x is the place along the wings (-1 to 1) and y is which gull

export const VERTEX = `
precision highp float;
attribute vec3 a;
uniform vec2 u_size;
uniform float u_dpr;
uniform float u_gap;
uniform float u_time;
uniform float u_rise;
varying vec4 v_color;
varying float v_px;

const vec3 CLAY=vec3(.851,.467,.341);
const vec3 GOLD=vec3(1.,.792,.522);
const vec3 PEACH=vec3(1.,.700,.545);
const vec3 CREAM=vec3(1.,.968,.915);
const float HORIZON=-.10;

float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float noise(vec2 p){
  vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);
}

float swell(float x,float z){
  // Long rollers that travel to the shore, with sharper tops than a plain wave.
  float ph=z*2.7+noise(vec2(x*.55,z*.35))*3.4+u_time*.95;
  float a=pow(.5+.5*sin(ph),2.6);
  float b=.5+.5*sin(z*6.1-x*1.9+u_time*1.5+noise(vec2(x,z)*1.3)*3.);
  return a*.78+b*.22;
}

void main(){
  float aspect=u_size.x/u_size.y;
  float grow=u_gap/8.;
  vec2 sun=vec2(.07,HORIZON+mix(-.17,.172,u_rise));
  float r=.150;
  vec2 p;float px;vec3 col;float alpha;

  if(a.z<.5){
    p=a.xy;
    float d=length(p-sun);
    float up=(p.y-sun.y)/r;
    float over=p.y-HORIZON;
    float inside=1.-smoothstep(r-.004,r+.004,d);
    // Thin rings of light travel out from the sun, a little like a signal.
    float ring=pow(.5+.5*sin((d-r)*74.-u_time*1.15),4.);
    float glow=exp(-max(d-r,0.)*4.3)*(.35+.65*u_rise);
    float twinkle=.7+.3*sin(u_time*.9+hash(p*91.)*40.);
    px=1.1+glow*(2.1+ring*2.3);
    col=mix(vec3(.62,.55,.52),mix(CLAY,GOLD,glow*glow),clamp(glow*2.2,0.,1.));
    alpha=.18*twinkle+glow*(.36+.60*ring);
    // Long morning clouds, lit from below.
    vec2 q=vec2(p.x*3.1+u_time*.012,over*17.);
    float n=noise(q)*.6+noise(q*2.1+5.)*.3+noise(q*4.3)*.1;
    float cloud=smoothstep(.50,.72,n)*smoothstep(.05,.13,over)*(1.-smoothstep(.27,.40,over));
    float lit=.35+.65*exp(-abs(p.x-sun.x)*2.4);
    px=mix(px,4.6,cloud*.85);
    col=mix(col,mix(CLAY,PEACH,lit*(.4+.6*u_rise)),cloud);
    alpha=max(alpha,cloud*(.22+.50*lit*(.35+.65*u_rise)));
    // The pearl: bright cream nearly all the way down, warm only at its lower edge.
    vec3 body=mix(CLAY,GOLD,smoothstep(-1.05,-.45,up));
    body=mix(body,CREAM,smoothstep(-.60,.25,up));
    px=mix(px,6.9,inside);col=mix(col,body,inside);alpha=mix(alpha,1.,inside);
    // A headland on the right, with its top edge catching the light.
    float e=clamp(1.-abs(p.x-aspect*.5-.02)/(.20+aspect*.10),0.,1.);
    float top=pow(e,1.25)*.105+(noise(vec2(p.x*22.,1.))-.5)*.022*step(.02,e);
    float land=step(over,top)*step(.004,top);
    float rim=smoothstep(.020,.0,top-over);
    px=mix(px,4.2,land);
    col=mix(col,mix(vec3(.30,.27,.30),CLAY,rim*(.35+.65*u_rise)),land);
    alpha=mix(alpha,.62+.38*rim,land);
    px*=grow;
    // The horizon hides whatever is still under the water.
    alpha*=smoothstep(HORIZON-.001,HORIZON+.001,p.y);
  }else if(a.z<1.5){
    // Sea and beach. a.x runs across, a.y runs from the shore (0) to the horizon (1).
    float z=1.05*pow(64.,a.y);
    float x=a.x*pow(z,.86);
    float swing=.5+.5*sin(u_time*.5);
    float shore=1.50-x*.17+(noise(vec2(x*1.5,3.))-.5)*.34-swing*.20;
    float out_=z-shore;
    float water=smoothstep(0.,.10,out_);
    float w=swell(x,z);
    float h=(w-.3)*.135*water*smoothstep(-.1,1.3,out_);
    p=vec2(x/z*.82,HORIZON+(-.47+h)/z);
    float near=1./z;
    float calm=exp(-z*.10);
    float crest=smoothstep(.45,.92,w);
    float off=p.x-sun.x;
    // The sun's road across the water, broken up by the waves.
    float wide=.060+.13*near;
    float spark=noise(vec2(x*5.+u_time*.35,z*7.-u_time*.9));
    float road=exp(-off*off/(wide*wide))*smoothstep(.02,.55,u_rise)*(.30+.70*smoothstep(.30,.62,spark))*water;
    float warm=exp(-off*off*9.)*(.2+.8*u_rise)*smoothstep(.02,.30,near+.22);
    // White tops on the rollers, and lace where the last wave slides up the sand.
    float cap=smoothstep(.80,.96,w)*smoothstep(.46,.66,noise(vec2(x*2.6,z*1.4+u_time*.3)))*calm*smoothstep(.35,1.,out_);
    float foam=smoothstep(-.06,.0,out_)*(1.-smoothstep(.05,.17,out_));
    float wash=smoothstep(.1,.2,out_)*(1.-smoothstep(.25,.6,out_))*smoothstep(.56,.72,noise(vec2(x*5.,z*6.-u_time*.25)));
    vec3 deep=mix(vec3(.17,.38,.46),vec3(.24,.55,.63),u_rise);
    vec3 light=mix(vec3(.38,.62,.68),vec3(.58,.88,.90),u_rise);
    vec3 sea=mix(deep,light,clamp(crest*.8+(1.-calm)*.25,0.,1.));
    sea=mix(sea,mix(CLAY,PEACH,.55),warm*(.12+.40*crest));
    vec3 sand=mix(vec3(.50,.38,.31),vec3(.80,.60,.46),u_rise)*(.80+.35*noise(vec2(x*9.,z*14.)));
    col=mix(sand,sea,water);
    col=mix(col,mix(GOLD,CREAM,spark),clamp(road*1.2,0.,1.));
    col=mix(col,CREAM,clamp(foam+wash*.85+cap,0.,1.));
    px=1.5+3.0*near+crest*1.7*near+road*(1.3+2.3*near)+foam*2.2+wash*1.3+cap*1.8;
    alpha=mix(.72,.62+.36*crest,water);
    alpha=clamp(max(alpha,max(road,max(foam,max(wash*.85,cap)))),0.,1.);
    px*=mix(.72,1.,smoothstep(.55,.95,grow));
  }else if(a.z<2.5){
    // A small sailboat, out where the light is.
    float side=aspect*.5*.56;
    float bob=sin(u_time*.95)*.0035;
    float tilt=sin(u_time*.95+1.)*.045;
    vec2 q=mat2(cos(tilt),sin(tilt),-sin(tilt),cos(tilt))*a.xy;
    p=vec2(-side+u_time*.0007,HORIZON-.026+bob)+q;
    float sail=step(.012,a.y);
    col=mix(vec3(.93,.55,.40),mix(PEACH,CREAM,smoothstep(-.03,.03,a.x)),sail);
    px=2.5*max(.75,grow);alpha=mix(1.,.55+.45*u_rise,sail);
  }else{
    // Gulls, crossing slowly.
    float id=a.y;
    float flap=sin(u_time*(2.3+id*.35)+id*2.1);
    float s=.021-.0035*id;
    float w=abs(a.x);
    vec2 q=vec2(a.x*s,(sin(w*2.7)*.42-w*.20+flap*w*w*.45)*s);
    float at=aspect*(.18+.085*id)+u_time*.0028;
    p=vec2(at,HORIZON+.415+.030*sin(id*2.4)+.004*sin(u_time*.6+id))+q;
    col=CREAM;px=(2.3-w*.7)*max(.7,grow);alpha=.35+.55*u_rise;
  }

  v_color=vec4(col,alpha);
  v_px=px*u_dpr;
  gl_PointSize=v_px+1.5;
  gl_Position=vec4(p.x*2./aspect,p.y*2.,0.,1.);
}
`;

export const FRAGMENT = `
precision mediump float;
varying vec4 v_color;
varying float v_px;
void main(){
  // A round dot with a soft edge one pixel wide.
  float d=length(gl_PointCoord-.5)*(v_px+1.5);
  float k=v_color.a*(1.-smoothstep(v_px*.5-.5,v_px*.5+.5,d));
  gl_FragColor=vec4(v_color.rgb*k,k);
}
`;
