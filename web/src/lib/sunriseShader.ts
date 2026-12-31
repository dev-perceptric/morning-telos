// The sunrise on the log in and sign-up screens, drawn live as thousands of points of light (WebGL). The picture is the
// old Vietnamese image "minh châu xuất hải": a bright pearl coming up out of the sea. It uses the logo's own colors: ink
// behind, clay for the sun and cream for the light. Drawn by components/Sunrise.tsx.
//
// Every point carries a = (x, y, kind). Kind 0 is the sky and sun, on a flat grid. Kind 1 is the sea and beach, laid out
// in rows that run from the shore to the horizon, so the waves really move up and down.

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
const vec3 EMBER=vec3(.757,.373,.235);
const vec3 CREAM=vec3(1.,.945,.885);
const float HORIZON=-.10;

float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float noise(vec2 p){
  vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);
}

void main(){
  float aspect=u_size.x/u_size.y;
  vec2 sun=vec2(.07,HORIZON+mix(-.17,.172,u_rise));
  float r=.150;
  vec2 p;float px;vec3 col;float alpha;

  if(a.z<.5){
    // Sky and sun.
    p=a.xy;
    float d=length(p-sun);
    float up=(p.y-sun.y)/r;
    float inside=1.-smoothstep(r-.004,r+.004,d);
    // Thin rings of light travel out from the sun, a little like a signal.
    float ring=pow(.5+.5*sin((d-r)*74.-u_time*1.15),5.);
    float glow=exp(-max(d-r,0.)*5.2)*(.30+.70*u_rise);
    float twinkle=.75+.25*sin(u_time*.9+hash(p*91.)*40.);
    px=mix(1.05+glow*(1.5+ring*2.),6.1,inside)*u_gap/8.;
    vec3 body=mix(EMBER,mix(CLAY,CREAM,smoothstep(.05,1.,up)),smoothstep(-1.,.25,up));
    col=mix(mix(vec3(.62,.55,.52),CLAY,clamp(glow*2.2,0.,1.)),body,inside);
    alpha=mix(.17*twinkle+glow*(.30+.55*ring),1.,inside);
    // The horizon hides whatever is still under the water.
    alpha*=smoothstep(HORIZON-.001,HORIZON+.001,p.y);
  }else{
    // Sea and beach. a.x runs across, a.y runs from the shore (0) to the horizon (1).
    float z=1.05*pow(64.,a.y);
    float x=a.x*pow(z,.86);
    float swing=.5+.5*sin(u_time*.5);
    float shore=1.62-x*.17+(noise(vec2(x*1.5,3.))-.5)*.42-swing*.24;
    float water=smoothstep(0.,.12,z-shore);
    float h=sin(z*2.3+x*.7+u_time*1.05)*.030+sin(z*4.6-x*1.7+u_time*1.45)*.017+sin(x*2.8+z*1.2-u_time*.8)*.014;
    h*=water*smoothstep(0.,1.6,z-shore+.25);
    p=vec2(x/z*.82,HORIZON+(-.47+h)/z);
    float near=1./z;
    float crest=smoothstep(-.02,.045,h);
    // The sun's road across the water.
    float off=p.x-sun.x;
    float wide=.055+.10*near;
    float spark=noise(vec2(x*5.+u_time*.35,z*7.-u_time*.9));
    float road=exp(-off*off/(wide*wide))*smoothstep(.02,.55,u_rise)*(.35+.65*smoothstep(.35,.7,spark))*water;
    float warm=exp(-off*off*7.)*(.25+.75*u_rise);
    float foam=smoothstep(-.05,.01,z-shore)*(1.-smoothstep(.02,.13,z-shore));
    float wash=smoothstep(.08,.2,z-shore)*(1.-smoothstep(.25,.75,z-shore))*smoothstep(.52,.75,noise(vec2(x*5.,z*6.-u_time*.25)));
    px=1.25+1.75*near+crest*.9*near+road*(1.1+2.1*near)+foam*1.9+wash*1.;
    vec3 sea=mix(vec3(.56,.47,.44),CLAY,clamp(warm*.8+crest*.25,0.,1.));
    col=mix(sea,mix(CLAY,CREAM,.35+.65*spark),clamp(road,0.,1.));
    col=mix(vec3(.60,.52,.47),col,water);
    col=mix(col,CREAM,clamp(foam+wash*.8,0.,1.));
    alpha=mix(.30,.36+.42*crest+.34*warm,water);
    alpha=clamp(max(alpha,max(road,max(foam*.95,wash*.7))),0.,1.);
    alpha*=1.-.45*smoothstep(.86,1.,a.y)*(1.-warm);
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
