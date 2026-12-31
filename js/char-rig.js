/* Classic r128. Bind coordinates in metres, +Y up, +Z forward. */
(function (root) {
  'use strict';
  var G = root.Game = root.Game || {}, T = root.THREE || (typeof THREE!=='undefined' && THREE);
  var slots = ['skin','eye','hair','cotton','denim','leather','fabric','metal'];
  var NPC_PBR = [[.64,0],[.26,0],[.56,.05],[.88,0],[.92,0],[.78,.04],[.92,.03],[.26,.88]];
  var tau = 2*Math.PI, sin = Math.sin, cos = Math.cos;
  // Shoulder: torso/clavicle/arm. Hip pairs use ONLY the ipsilateral thigh.
  var JOINT_PROFILES = {
    shoulder:[.2,.35,.45], elbow:[0,.15,.5,.85,1], wrist:[.55,.45],
    hip:[[.9,.1],[.6,.4],[.15,.85]], knee:[0,.2,.5,.8,1],
    neck:[.15,.7,.15], jaw:[1], ear:[1]
  };
  // Hoisted scratch vectors avoid per-vertex allocations in loftTube and build.
  var _x = T && new T.Vector3(), _t = T && new T.Vector3(), _z = T && new T.Vector3();
  var _p = T && new T.Vector3(), _prev = T && new T.Vector3(), _c = T && new T.Vector3();
  function clamp(x,a,b) { return Math.max(a,Math.min(b,x)); }
  function smoothBlendWeight(d,h,b0,b1) {
    var t = h>0 ? clamp((d+h)/(2*h),0,1) : +(d>=0);
    t *= t*(3-2*t);
    return [{b:b0,w:1-t},{b:b1,w:t}];
  }
  function bone(b,max) { return clamp(isFinite(b)?Math.floor(b):0,0,max); }
  function normalizeInfluences(list,max) {
    max = max==null ? 65535 : clamp(max,0,65535);
    list = list || [];
    var byBone = {}, out = [], sum = 0;
    list.forEach(function (v) {
      var b = bone(v.b,max);
      if (!(v.w>0 && isFinite(v.w))) return;
      if (!byBone[b]) out.push(byBone[b]={b:b,w:0});
      byBone[b].w += +v.w;
    });
    out.sort(function (a,b) { return b.w-a.w; });
    out = out.slice(0,4);
    out.forEach(function (v) { sum += v.w; });
    if (!sum || !isFinite(sum)) return [{b:bone(list[0] && list[0].b,max),w:1}];
    out.forEach(function (v) { v.w /= sum; });
    return out;
  }
  // Normalize packed four-component attributes in place.
  function normalizeWeights(indices,weights,max) {
    for (var i=0;i<weights.length;i+=4) {
      var list = [], j;
      for (j=0;j<4;j++) list.push({b:indices[i+j],w:weights[i+j]});
      list = normalizeInfluences(list,max);
      for (j=0;j<4;j++) {
        indices[i+j] = list[j] ? list[j].b : 0;
        weights[i+j] = list[j] ? list[j].w : 0;
      }
    }
    return weights;
  }
  function linear(hex) { return new T.Color(hex).convertSRGBToLinear(); }
  function paintSlots(g,palette) {
    var regions=g.userData.colorRegions, c=g.attributes.color;
    for (var key in regions) {
      if (palette[key]==null) continue;
      var rgb=linear(palette[key]), list=regions[key];
      for (var i=0;i<list.length;i++) c.setXYZ(list[i],rgb.r,rgb.g,rgb.b);
    }
    c.needsUpdate=true;
    return g;
  }
  function recolorRegion(g,from,to) {
    var a=linear(from), b=linear(to), c=g.attributes.color;
    for (var i=0;i<c.count;i++) {
      if (Math.abs(c.getX(i)-a.r)+Math.abs(c.getY(i)-a.g)+Math.abs(c.getZ(i)-a.b)<1e-6)
        c.setXYZ(i,b.r,b.g,b.b);
    }
    c.needsUpdate=true;
    return g;
  }
  function ensureUniqueColors(g) {
    var copy=new T.BufferGeometry(), k, i;
    copy.setIndex(g.index);
    for (k in g.attributes) copy.setAttribute(k,k==='color'?g.attributes[k].clone():g.attributes[k]);
    for (i=0;i<g.groups.length;i++) copy.addGroup(g.groups[i].start,g.groups[i].count,g.groups[i].materialIndex);
    copy.userData.colorRegions=g.userData.colorRegions;
    return copy;
  }
  function slot(k) {
    var n=typeof k==='string'?slots.indexOf(k):k;
    if (!(n>=0 && n<8 && n%1===0)) throw Error('Unknown character material '+k);
    return n;
  }
  function RigBuilder(max) {
    this.max=max && typeof max==='object' ? max.maxBone : max;
    this.position=[]; this.uv=[]; this.color=[]; this.skinThin=[];
    this.skinIndex=[]; this.skinWeight=[]; this.seams=[];
    this.faces=slots.map(function () { return []; });
    this.regions=Object.create(null);
  }
  RigBuilder.prototype.vertex=function (p,u,v,r) {
    var i=this.skinThin.length, key=r.region==null?slots[r.mat]:r.region;
    (this.regions[key] || (this.regions[key]=[])).push(i);
    this.position.push(p.x,p.y,p.z);
    this.uv.push(u,v);
    this.color.push(r.rgb.r,r.rgb.g,r.rgb.b);
    this.skinThin.push(r.thin || 0);
    for (var j=0;j<4;j++) {
      var w=r.weights[j];
      this.skinIndex.push(w?w.b:0);
      this.skinWeight.push(w?w.w:0);
    }
    return i;
  };
  RigBuilder.prototype.build=function () {
    var g=new T.BufferGeometry(), idx=[], i, j, k;
    for (k=0;k<this.faces.length;k++) {
      var f=this.faces[k];
      if (f.length) g.addGroup(idx.length,f.length,k);
      for (i=0;i<f.length;i++) idx.push(f[i]);
    }
    g.setIndex(idx);
    var sizes={position:3,uv:2,color:3,skinThin:1,skinIndex:4,skinWeight:4};
    for (var key in sizes) {
      var A=key==='skinIndex'?Uint16Array:Float32Array;
      g.setAttribute(key,new T.BufferAttribute(new A(this[key]),sizes[key]));
    }
    g.setAttribute('uv2',g.attributes.uv);
    g.userData.colorRegions=this.regions;
    // Accumulate unnormalized face crosses before joining only paired wrap vertices.
    var normal=new T.BufferAttribute(new Float32Array(this.position.length),3);
    var na=normal.array, p=g.attributes.position;
    for (i=0;i<idx.length;i+=3) {
      _x.fromBufferAttribute(p,idx[i]);
      _t.fromBufferAttribute(p,idx[i+1]).sub(_x);
      _z.fromBufferAttribute(p,idx[i+2]).sub(_x);
      _t.cross(_z);
      for (j=i;j<i+3;j++) {
        k=3*idx[j];
        na[k]+=_t.x; na[k+1]+=_t.y; na[k+2]+=_t.z;
      }
    }
    for (i=0;i<this.seams.length;i++) {
      var s=this.seams[i];
      _x.fromBufferAttribute(normal,s[0]).add(_t.fromBufferAttribute(normal,s[1]));
      _x.toArray(na,3*s[0]); _x.toArray(na,3*s[1]);
    }
    for (i=0;i<p.count;i++) {
      _x.fromBufferAttribute(normal,i);
      if (!_x.lengthSq()) _x.set(0,1,0);
      _x.normalize().toArray(na,3*i);
    }
    g.setAttribute('normal',normal);
    return g;
  };

  // theta=0 faces forward on upright tubes. Transport the transverse axis along bends.
  function loftTube(builder,o) {
    var rings=o.rings, n=Math.max(3,Math.floor(o.segments || o.cols || 16));
    var dist=[], bumps=[], rows=[], i, j, m;
    _x.set(1,0,0);
    for (i=0;i<rings.length;i++) {
      _c.fromArray(rings[i].p);
      dist.push(i?dist[i-1]+_c.distanceTo(_prev):0);
      _prev.copy(_c);
      for (j=0;rings[i].bumps && j<rings[i].bumps.length;j++) bumps.push({s:dist[i],v:rings[i].bumps[j]});
    }
    for (i=0;i<rings.length;i++) {
      var r=rings[i], pts=[], uvs=[], u=0;
      _t.fromArray(rings[Math.min(i+1,rings.length-1)].p).sub(_c.fromArray(rings[Math.max(0,i-1)].p)).normalize();
      if (!_t.lengthSq()) _t.set(0,1,0);
      if (Math.abs(_x.dot(_t))>.999) _x.set(0,Math.abs(_t.y)<.9?1:0,Math.abs(_t.y)<.9?0:1);
      _x.addScaledVector(_t,-_x.dot(_t)).normalize();
      _z.copy(_x).cross(_t);
      _c.fromArray(r.p);
      var mat=slot(r.matSlot!=null?r.matSlot:o.matSlot || 0);
      var tile=o.tile==null?(mat===0?12:mat>=3 && mat<=6?4.5:1):o.tile;
      var hex=r.col!=null?r.col:o.col;
      var row={mat:mat,region:r.region!=null?r.region:o.region,rgb:linear(hex==null?0xffffff:hex),
        thin:r.thin!=null?r.thin:o.thin,weights:normalizeInfluences(r.weights || o.weights || [{b:o.bone,w:1}],builder.max),
        seam:r.seamGroup!=null?r.seamGroup:o.seamGroup,pts:pts,uvs:uvs};
      for (j=0;j<=n;j++) {
        var th=j===n?0:j*tau/n, scale=1;
        for (m=0;m<bumps.length;m++) {
          var q=bumps[m], v=q.v, angle=th-v.theta;
          var ds=(dist[i]-q.s)/(v.sigS || .03), da=Math.atan2(sin(angle),cos(angle))/(v.sigTheta || .4);
          scale+=v.amp*Math.exp(-.5*(ds*ds+da*da));
        }
        var dx=sin(th)*r.rx*scale, dz=cos(th)*r.rz*scale;
        _p.copy(_c).addScaledVector(_x,dx).addScaledVector(_z,dz)
          .addScaledVector(_t,dx*(r.skewX || 0)+dz*(r.skewZ || 0));
        if (o.shape) o.shape(_p,th,i,row);
        if (j) u+=_p.distanceTo(_prev);
        _prev.copy(_p);
        pts.push(_p.x,_p.y,_p.z);
        var uvPair=o.uv?o.uv(_p,th,i):[u*tile,dist[i]*tile];
        uvs.push(uvPair[0],uvPair[1]);
      }
      rows.push(row);
    }
    function emit(row) {
      var start=builder.skinThin.length, pts=row.pts, uvs=row.uvs;
      for (var k=0;k<=n;k++) builder.vertex(_p.set(pts[3*k],pts[3*k+1],pts[3*k+2]),uvs[2*k],uvs[2*k+1],row);
      builder.seams.push([start,start+n]);
      return start;
    }
    function cap(i,flip) {
      var r=rows[i], f=builder.faces[r.mat], pts=r.pts;
      var center=builder.vertex(_c.fromArray(rings[i].p),.5,.5,r), start=builder.skinThin.length, k;
      for (k=0;k<n;k++) builder.vertex(_p.set(pts[3*k],pts[3*k+1],pts[3*k+2]),.5+.5*sin(k*tau/n),.5+.5*cos(k*tau/n),r);
      for (k=0;k<n;k++) f.push(center,flip?start+(k+1)%n:start+k,flip?start+k:start+(k+1)%n);
    }
    var prev;
    for (i=1;i<rows.length;i++) {
      var r=rows[i-1], f=builder.faces[r.mat];
      if (i===1 || r.seam!==rows[i-2].seam) prev=emit(r);
      var next=emit(rows[i]);
      for (j=0;j<n;j++) f.push(prev+j,prev+j+1,next+j,next+j,prev+j+1,next+j+1);
      prev=next;
    }
    if (o.capStart) cap(0,true);
    if (o.capEnd) cap(rows.length-1,false);
    return builder;
  }

  // Part profiles use millimetres [x,y,z,halfWidth,halfDepth,optional weights].
  // opts.p is the neck, wrist, ankle or tail root in metres. side is +/-1.
  function part(builder,o) {
    var origin=o.p || o.origin || [0,0,0], unit=(o.scale || 1)*.001;
    function tube(mat,col,path,n,thin,extra) {
      extra=extra || {};
      var rings=path.map(function (v) {
        return {p:[origin[0]+unit*v[0],origin[1]+unit*v[1],origin[2]+unit*v[2]],
          rx:v[3]*unit,rz:(v[4]==null?v[3]:v[4])*unit,weights:v[5]};
      });
      loftTube(builder,{rings:rings,segments:n || 10,matSlot:mat,col:col,thin:thin,
        bone:o.bone,weights:o.weights,region:extra.region || o.region,capStart:true,capEnd:true,
        tile:mat===0?12:4.5,shape:extra.level?function (p,t,i) {
          // Keep facial sections horizontal even where the profile curves sharply.
          p.y=rings[i].p[1];
          p.z=rings[i].p[2]+rings[i].rz*cos(t);
          if (extra.shape) extra.shape(p,t,i);
        }:extra.shape,uv:extra.eye && function (p) {
          return [.5+((p.x-origin[0])/unit-extra.eye[0])/36,.5+((p.y-origin[1])/unit-extra.eye[1])/36];
        }});
    }
    tube.unit=unit;
    tube.oval=function (mat,col,x,y,z,w,h,d,thin,eye) {
      var path=[];
      for (var i=-4;i<=4;i++) {
        var t=i*.38;
        path.push([x,y+h*sin(t),z,w*cos(t),d*cos(t)]);
      }
      tube(mat,col,path,eye?24:14,thin,{eye:eye});
    };
    return tube;
  }
  function addSculptedHead(b,o) {
    o=o || {};
    var tube=part(b,{p:o.p || o.origin,scale:o.scale,bone:o.headBone==null?o.bone:o.headBone}),
      skin=o.skin==null?0xc38a68:o.skin, hair=o.hair==null?0x39281e:o.hair,
      lip=o.lip==null?0xa95950:o.lip, jaw=o.female?58:66;
    tube(0,skin,[[0,24,18,34,42],[0,32,26,46,56],[0,42,20,jaw,72],[0,56,12,jaw+5,81],
      [0,67,6,75,91],[0,77,1,79,95],[0,94,0,84,96],[0,108,0,86,97],
      [0,119,-2,84,96],[0,130,-3,83,97],[0,140,-4,84,100],[0,150,-5,86,104],
      [0,164,-6,87,103],[0,184,-7,85,97],[0,204,-8,76,85],[0,222,-9,56,64],
      [0,233,-9,30,37],[0,237,-9,5,7]],48,0,{level:true,shape:function (p,t,i) {
        var a=Math.abs(Math.atan2(sin(t),cos(t)));
        function ridge(k,w) { return Math.exp(-Math.pow((a-k)/w,2)); }
        var cheek=i===6 || i===7?8:i===5 || i===8?3:0;
        var socket=i===9?-8:i===8?-5:i===10?-3:0;
        var chin=i===2?5:i===1 || i===3?3:0;
        p.z+=tube.unit*(cheek*ridge(.55,.33)+socket*ridge(.4,.25)
          +(i===11?5:i===10?3:0)*ridge(.38,.32)+chin*ridge(0,.4)
          +(i===5?2.5*ridge(.08,.14)-1.4*ridge(.29,.08):0));
      }});
    tube(0,skin,[[0,75,89,5,9],[0,81,91,7,12],[0,87,94,13,19],[0,94,98,13,24],
      [0,101,95,11,22],[0,116,89,9,18],[0,136,87,8,15],[0,150,88,10,12]],16,.30,{level:true});
    [-1,1].forEach(function (s) {
      var x=s*33;
      tube.oval(0,skin,s*12,89,98,7,7,13,.30);
      tube.oval(0,0x62392e,s*10,85,107,3.5,1.8,3,.30);
      // The visible corneal dome follows the socket slope. Its lids crop the iris.
      var dome=[];
      for (var d=-5;d<=5;d++) {
        var radius=Math.sqrt(1-d*d/25.1);
        dome.push([x,128+d*1.15,82,16*radius,12*radius]);
      }
      tube(1,0xffffff,dome,24,0,{eye:[x,128],shape:function (p,t,i) {
        var u=s*sin(t)*dome[i][3]/16;
        p.z-=tube.unit*7*u;
        p.y+=tube.unit*u;
      }});
      var upper=[],lower=[],brow=[],rim=[],fold=[];
      for (var i=-7;i<=7;i++) {
        var u=i/7, arch=1-u*u, z=90-6*u*u-7*u;
        upper.push([x+s*u*16,128+6.2*arch+u,z,1.6+1.5*arch,5.5]);
        lower.push([x+s*u*16,128-6*arch+u,z-1,1.4+.7*arch,5]);
        brow.push([x+s*u*21,145+5*arch+u*(o.expression==='stern'?5:1),97-7*u*u-9*u,
          (o.female?2.1:3.2)*(1-.65*u*u),2.6]);
      }
      tube(0,skin,upper); tube(0,skin,lower); tube(2,hair,brow);
      tube.oval(0,skin,s*85,115,-3,11,26,15,.85);
      tube.oval(0,0x955d49,s*95,115,-3,2,16,9,.85);
      for (i=0;i<=18;i++) {
        var t=i*.32-1.4;
        rim.push([s*(93+2*cos(t)),116+22*sin(t),-4+13*cos(t),3.4]);
        if (i<12) fold.push([s*97,117+13*sin(t),-3+6*cos(t),2.2]);
      }
      tube(0,skin,rim,8,.85); tube(0,skin,fold,8,.85);
    });
    var top=[],bottom=[],line=[];
    for (var i=-10;i<=10;i++) {
      var u=i/10, k=1-u*u, z=91+6*k;
      top.push([25*u,67+3*k+2*sin(Math.abs(u)*6)*k,z,1+2.5*k,2+3*k]);
      bottom.push([25*u,67-4*k,z,1+3*k,2+4*k]);
      line.push([25*u,67-k,z+4*k,.45+.45*k,1]);
    }
    tube(0,lip,top,10,.15); tube(0,lip,bottom,10,.15); tube(0,0x663330,line,6,.15);
  }

  function addPonytail(b,o) {
    o=o || {};
    var tube=part(b,o), bones=o.bones || [o.bone || 0], path=[];
    for (var i=0;i<=12;i++) {
      var t=i/12, f=t*(bones.length-1), j=Math.floor(f);
      path.push([8*sin(5*t),-220*t,-68*sin(t*2),13+15*sin(4*t),14+10*sin(4*t),
        smoothBlendWeight(f-j-.5,.5,bones[j],bones[Math.min(j+1,bones.length-1)])]);
    }
    tube(2,o.hair==null?0x33241d:o.hair,path,16);
  }
  function addLayeredHair(b,o) {
    o=o || {};
    var tube=part(b,o), style=o.style || 'short', col=o.hair==null?0x33241d:o.hair;
    var origin=o.p || o.origin || [0,0,0];
    var size=style==='afro'?1.35:style==='curly'?1.12:1, shell=[];
    // Horizontal sections follow the skull with clearance for the reduced mesh.
    var short=style==='short';
    var profile=short ? [[96,88,99,0],[119,87,99,-2],[130,86,100,-3],[150,89,107,-5],
      [164,90,106,-6],[184,89,101,-7],[204,84,95,-7],[222,70,81,-6],
      [233,54,64,-4],[245,32,39,0],[251,5,7,3]] : [[98,90,105],[130,89,105],[150,92,110],[164,93,109],[184,91,103],
      [204,82,92],[222,63,72],[233,40,49],[237,30,36],[242,5,7]];
    function scalp(a,i,lift) {
      var c=cos(a), edge=132+34*c+10*Math.pow(Math.max(0,c),2);
      if (short) {
        // Clear the ear, dipping into a short sideburn just in front of it.
        edge+=11*Math.exp(-55*c*c)-9*Math.exp(-110*(c-.25)*(c-.25))+2*sin(5*a)*Math.max(0,c);
      }
      var fade=short?5:4, y=i<fade?edge+(184-edge)*i/fade:profile[i][0];
      var k=1;
      while (profile[k][0]<y) k++;
      var lo=profile[k-1], hi=profile[k], f=(y-lo[0])/(hi[0]-lo[0]);
      var w=lo[1]+f*(hi[1]-lo[1]), d=lo[2]+f*(hi[2]-lo[2]);
      var z=short?lo[3]+f*(hi[3]-lo[3]):-7;
      return [(size*w+lift)*sin(a),150+(y-150)*size+lift*i/9,z+(size*d+lift)*c];
    }
    for (var i=0;i<profile.length;i++) shell.push([0,150+(profile[i][0]-150)*size,-7,profile[i][1],profile[i][2]]);
    tube(2,col,shell,48,0,{shape:function (p,a,i) {
      var v=scalp(a,i,0);
      p.set(origin[0]+tube.unit*v[0],origin[1]+tube.unit*v[1],origin[2]+tube.unit*v[2]);
    }});
    for (i=0;i<26;i++) {
      var path=[], angle=tau*i/26, back=cos(angle)<.45;
      for (var j=0;j<=10;j++) {
        var f=j/10, a=angle+.24*(1-f), crown=1-f*f;
        var lift=style==='buzz'?1:5+3*sin(i*7)+(size>1?7*sin(i+f*18):0);
        var width=style==='buzz'?5:15;
        if (short) {
          var front=Math.max(0,cos(angle)), wave=sin(i*7);
          lift=(6+wave+4*front)*crown;
          a+=.32*crown+.08*front*sin(angle+.5);
          width=3+10*crown;
        }
        if (style==='pony' && !back) {
          a+=.13*sin(2*angle)*(1-f);
          lift*=1-f*f*f;
        }
        var v=scalp(a,short?10-j:Math.min(9,10-j),lift);
        if (!j) { v[0]*=.25; v[2]=-7; v[1]+=2; }
        if (style==='long' && back && j>7) v[1]-=(j-7)*(65+7*sin(i));
        if ((style==='pony' || style==='bun') && cos(angle)<.25 && j>7) {
          var pull=(j-7)/3;
          a+=(Math.PI-a)*pull;
          v=scalp(a,3,lift);
          v[1]+=(180-v[1])*pull;
          v[2]+=(-118-v[2])*pull;
        }
        if (short) v[1]+=front*crown*6;
        path.push([v[0],v[1],v[2],width*(1-.94*Math.pow(f,5)),style==='buzz'?1:2.8-2*f]);
      }
      tube(2,col,path,6);
    }
    if (style==='bun') tube.oval(2,col,0,184,-123,45,43,42);
    if (style==='pony') {
      tube.oval(2,col,0,180,-118,15,10,12);
      addPonytail(b,{hair:col,bone:o.bone,bones:o.bones,scale:o.scale,
        p:[origin[0],origin[1]+180*tube.unit,origin[2]-118*tube.unit]});
    }
  }

  function addArticulatedHand(b,o) {
    o=o || {};
    var tube=part(b,o), s=o.side===-1?-1:1, skin=o.skin==null?0xc38a68:o.skin, grip=o.pose==='grip';
    tube(0,skin,[[0,0,0,18,26],[0,-22,2,17,35],[0,-54,1,15,39],[0,-79,0,12,36]],16,0,
      {shape:function (p,t) { p.x+=s*tube.unit*5*sin(t)*sin(t); }});
    tube.oval(0,skin,-s*10,grip?-36:-41,19,14,grip?24:30,18);
    tube(0,skin,[[-s*8,-26,23,13],[-s*19,-44,37,12],[-s*29,-58,43,10],
      [-s*35,grip?-52:-70,grip?28:47,9],[-s*36,grip?-53:-79,grip?12:46,5]]);
    [69,77,71,56].forEach(function (length,i) {
      var path=[], x=0,y=-71+(i===3?6:0), z=27-18*i;
      // Leave the handle between the palm and the returning fingertips.
      var curl=grip && [[0,y],[6,-86],[16,-94],[29,-95],[40,-90],[44,-78],[41,-65+2*i]];
      for (var j=0;j<=6;j++) {
        if (grip) {
          x=-s*curl[j][0]; y=curl[j][1];
        } else if (j) {
          var angle=(.65+i*.09)*j/6;
          x-=s*sin(angle)*length/6; y-=cos(angle)*length/6;
        }
        path.push([x,y,z+(1.5-i)*j*.45,(8.6-i*.45)*(j===6?.54:1-j*.035)]);
      }
      tube(0,skin,path);
    });
  }
  function addSculptedFoot(b,o) {
    o=o || {};
    var tube=part(b,o), s=o.side===-1?-1:1, style=o.style || 'sneaker', bare=style==='barefoot';
    var skin=o.skin==null?0xc38a68:o.skin, mat=bare?0:style==='sneaker'?6:5;
    var col=bare?skin:o.col==null?0x493932:o.col;
    [-1,1].forEach(function (d) { tube.oval(0,skin,s*d*29,d===-1?4:-7,-4,10,15,12); });
    tube(mat,col,[[0,-38,-58,20,25],[0,-33,-38,36,37],[0,-29,0,38,42],
      [-s*3,-38,45,36,30],[-s*5,-46,90,45,24],[-s*6,-50,122,49,17],
      [-s*6,-48,135,49,22],[-s*8,-50,bare?148:174,44,19],[-s*11,-52,bare?156:193,25,12]],20);
    if (bare) {
      for (var i=0;i<5;i++) tube.oval(0,skin,s*(-40+18*i),-55,163-i*4,12-i,13-i,29-i*2);
      return;
    }
    tube(mat,col,[[0,-32,0,42,50],[0,0,0,42,46],[0,style==='boot'?92:12,0,41,43]],18);
    [0,1].forEach(function (i) {
      var y=-82+10*i;
      tube(5,i?(o.sole==null?0xe1ded5:o.sole):0x262425,[[0,y,-64,23,5],[0,y,-40,41,6],
        [0,y,36,42,6],[-6*s,y,121,53,6],[-8*s,y+2,169,48,6],[-10*s,y+7,197,24,5]],18);
    });
    tube(mat,col,[[0,12,26,28,6],[0,-4,57,28,6],[0,-23,106,30,5]]);
    if (style==='loafer') tube(5,col,[[-36,-26,83,10,4],[0,-13,83,10,4],[36,-26,83,10,4]]);
    else for (i=0;i<5;i++) {
      var y=6-i*6,z=46+i*12;
      tube(3,0xe8dfce,[[-28,y-5,z,2.2],[0,y+3,z+5,2.2],[28,y-9,z+10,2.2]],7);
    }
  }

  function installSkin128(mat) {
    var chunk=T.ShaderChunk && T.ShaderChunk.lights_physical_pars_fragment;
    if (chunk==null) return mat;
    var anchor='reflectedLight.directDiffuse += ( 1.0 - clearcoatDHR ) * irradiance * BRDF_Diffuse_Lambert( material.diffuseColor );';
    if (chunk.indexOf(anchor)<0) throw Error('Missing r128 physical directDiffuse anchor');
    var patched=chunk.replace(anchor,[
      'float nlS = dot(geometry.normal,directLight.direction);',
      'float wrapS = clamp((nlS+0.20)/1.20,0.0,1.0);',
      'vec3 softS = mix(vec3(dotNL),vec3(wrapS),vec3(0.35,0.17,0.10));',
      'float backS = vSkinThin * pow(max(-nlS,0.0),2.0);',
      'softS += vec3(0.12,0.028,0.012)*backS;',
      'reflectedLight.directDiffuse += (1.0-clearcoatDHR)*directLight.color*softS*BRDF_Diffuse_Lambert(material.diffuseColor);'
    ].join('\n'));
    mat.onBeforeCompile=function (s) {
      s.vertexShader='attribute float skinThin; varying float vSkinThin;\n'+s.vertexShader.replace(
        '#include <begin_vertex>','#include <begin_vertex>\nvSkinThin=skinThin;');
      s.fragmentShader='varying float vSkinThin;\n'+s.fragmentShader.replace('#include <lights_physical_pars_fragment>',patched);
    };
    mat.customProgramCacheKey=function () { return 'skin-wrap-r128-v1'; };
    mat.needsUpdate=true;
    return mat;
  }
  function canvas2d(w,h) {
    if (!root.document) return null;
    try {
      var canvas=root.document.createElement('canvas');
      canvas.width=w; canvas.height=h;
      return canvas.getContext('2d');
    } catch (e) { return null; }
  }
  function texture(pixel,srgb,size) {
    size=size || 256;
    var ctx=canvas2d(size,size);
    if (ctx && (!ctx.createImageData || !ctx.putImageData)) ctx=null;
    var img=ctx && ctx.createImageData(size,size);
    var data=img?img.data:new Uint8ClampedArray(size*size*4), map;
    for (var i=0, len=size*size;i<len;i++) {
      var rgb=pixel(i%size,(i/size)|0);
      data[4*i]=rgb[0]; data[4*i+1]=rgb[1]; data[4*i+2]=rgb[2]; data[4*i+3]=255;
    }
    if (ctx) {
      ctx.putImageData(img,0,0);
      map=new T.CanvasTexture(ctx.canvas);
    } else {
      map=new T.DataTexture(new Uint8Array(data.buffer),size,size);
      map.generateMipmaps=map.flipY=map.needsUpdate=true;
    }
    map.encoding=srgb?T.sRGBEncoding:T.LinearEncoding;
    map.wrapS=map.wrapT=T.RepeatWrapping;
    map.minFilter=T.LinearMipmapLinearFilter; map.magFilter=T.LinearFilter;
    return map;
  }
  function gray(x) { return [x,x,x]; }
  function normal(x,y) {
    var k=127.5/Math.sqrt(1+x*x+y*y);
    return [127.5+k*x,127.5+k*y,127.5+k];
  }
  function eyePixel(x,y) {
    x-=128; y-=128;
    var r=Math.sqrt(x*x+y*y), a=Math.atan2(y,x);
    if (r<20) return [22,17,15];
    if (r<48) {
      var f=sin(83*a+r*.15)*9+cos(127*a-r*.09)*12+sin(47*a)*9;
      return [100+f,69+.8*f,43+.6*f];
    }
    if (r<54) return [46,34,28];
    var vein=Math.pow(Math.abs(sin(a*21+sin(r*.2))),18)*clamp((r-60)/55,0,1);
    return [204,195-13*vein,184-9*vein];
  }
  function neutral(img,contrast) {
    var w=img.width, h=img.height, ctx=canvas2d(w,h);
    ctx.drawImage(img,0,0);
    var pixels=ctx.getImageData(0,0,w,h), d=pixels.data, sum=0, i;
    for (i=0;i<d.length;i+=4) {
      d[i]=d[i]*.2126+d[i+1]*.7152+d[i+2]*.0722;
      sum+=d[i];
    }
    var mean=sum/(w*h);
    for (i=0;i<d.length;i+=4) d[i]=d[i+1]=d[i+2]=235+contrast*(d[i]-mean);
    ctx.putImageData(pixels,0,0);
    return ctx.canvas;
  }
  var maps, cache=[], npcCache=[], low=!!(G.settings && G.settings.quality==='low'), env=1;
  function createMaps() {
    var height=new Float32Array(65536), seed=17;
    for (var i=0;i<height.length;i++) {
      seed=seed*16807%2147483647;
      var x=(i&255)*tau/256, y=(i>>8)*tau/256;
      height[i]=.5*(seed/2147483647-.5)+.15*sin(19*x+7*y)*cos(23*y)+.1*cos(47*x-35*y);
    }
    function pore(x,y) { return height[(x&255)+256*(y&255)]; }
    maps=[
      {normalMap:texture(function (x,y) {
        return normal(pore(x-1,y)-pore(x+1,y),pore(x,y+1)-pore(x,y-1));
      }),roughnessMap:texture(function (x,y) { return gray(164+24*pore(x,y)); })},
      {map:texture(eyePixel,true)},
      {normalMap:texture(function (x,y) { return normal(.55*sin(x*tau/4+sin(y*tau/256)),.04*cos(x*tau/8)); })}
    ];
    var loader=root.document && root.document.createElementNS && canvas2d(1,1) && T.ImageLoader && new T.ImageLoader();
    var assets=root.__GTA_EMBEDDED_ASSETS__;
    // 64x64 procedural cloth fallbacks (overwritten once 1K JPGs load).
    var clothMaps=[
      ['map','diff',texture(function (x,y) { return gray(235+6*sin(x*tau/8)*cos(y*tau/8)); },true,64)],
      ['normalMap','nor_gl',texture(function (x,y) { return normal(.16*sin(x*tau/8),.16*cos(y*tau/8)); },false,64)],
      ['roughnessMap','rough',texture(function () { return gray(209); },false,64)],
      ['aoMap','ao',texture(function () { return gray(249); },false,64)]
    ];
    slots.slice(3,7).forEach(function (name,index) {
      var set=maps[index+3]={};
      clothMaps.forEach(function (entry) {
        var tex=set[entry[0]]=entry[2].clone();
        tex.needsUpdate=true;
        if (!loader) return;
        var rel='assets/textures/'+name+'/'+entry[1]+'.jpg';
        loader.load((assets && assets[rel]) || rel,function (img) {
          try {
            tex.image=entry[1]==='diff'?neutral(img,name==='fabric' ? .22 : .55):img;
            tex.needsUpdate=true;
          } catch (e) { /* Cross-origin canvas reads can fail on file://. Keep weave. */ }
        },undefined,function () { /* Offline: keep the procedural maps. */ });
      });
    });
  }
  var scales=[.08,1,.18,.16,.22,.18,.07,.08], intensities=[.36,.9,.45,1,1,1,1,1];
  function tune(set) {
    set.forEach(function (m,i) {
      m.normalScale.setScalar(low?0:scales[i]);
      m.envMapIntensity=intensities[i]*env;
    });
  }
  function tuneNpc(m) {
    if (m.normalScale) m.normalScale.setScalar(low?0:1);
    m.envMapIntensity=env;
  }
  function getMaterials(skinned) {
    var key=+!!skinned;
    if (cache[key]) return cache[key];
    if (!maps) createMaps();
    var set=slots.map(function (name,i) {
      var params={name:name,skinning:!!skinned,vertexColors:i!==1,
        roughness:[1,.26,.56,1,1,.9,.95,.26][i],metalness:[0,0,.05,0,0,.04,.03,.88][i]};
      if (i===1) { params.clearcoat=.8; params.clearcoatRoughness=.1; }
      if (i===2) params.side=T.DoubleSide;
      if (i>=3 && i<=6) params.aoMapIntensity=[.35,.38,.30,.35][i-3];
      if (maps[i]) Object.assign(params,maps[i]);
      var m=i===1?new T.MeshPhysicalMaterial(params):new T.MeshStandardMaterial(params);
      return i===0?installSkin128(m):m;
    });
    tune(set);
    return cache[key]=set;
  }
  function getNpcMaterial(skinned) {
    var key=+!!skinned;
    if (npcCache[key]) return npcCache[key];
    var m=new T.MeshStandardMaterial({name:'npc-unified',skinning:!!skinned,vertexColors:true,
      roughness:1.0,metalness:1.0,side:T.DoubleSide});
    m.onBeforeCompile=function (s) {
      var vs=s.vertexShader, fs=s.fragmentShader;
      if (vs && vs.indexOf('#include <begin_vertex>')>=0) {
        s.vertexShader='attribute vec2 npcMat;\nvarying vec2 vNpcMat;\n'+
          vs.replace('#include <begin_vertex>','#include <begin_vertex>\nvNpcMat = npcMat;');
      }
      if (fs && fs.indexOf('#include <roughnessmap_fragment>')>=0 && fs.indexOf('#include <metalnessmap_fragment>')>=0) {
        s.fragmentShader='varying vec2 vNpcMat;\n'+fs
          .replace('#include <roughnessmap_fragment>','#include <roughnessmap_fragment>\nroughnessFactor *= vNpcMat.x;')
          .replace('#include <metalnessmap_fragment>','#include <metalnessmap_fragment>\nmetalnessFactor *= vNpcMat.y;');
      }
    };
    m.customProgramCacheKey=function () { return 'npc-pbr-r128-v1'; };
    tuneNpc(m);
    return npcCache[key]=m;
  }
  function bakeNpcGeo(geo) {
    var arr=new Float32Array(geo.attributes.position.count*2);
    var groups=geo.groups, idx=geo.index && geo.index.array, i, j;
    for (i=0;i<groups.length;i++) {
      var gr=groups[i], pair=NPC_PBR[gr.materialIndex] || NPC_PBR[0];
      for (j=gr.start;j<gr.start+gr.count;j++) {
        var vi=(idx?idx[j]:j)*2;
        arr[vi]=pair[0];
        arr[vi+1]=pair[1];
      }
    }
    geo.setAttribute('npcMat',new T.Float32BufferAttribute(arr,2));
    geo.clearGroups();
    return geo;
  }
  function setQuality(value) {
    low=typeof value==='string'?value==='low':!!value;
    cache.forEach(tune);
    npcCache.forEach(tuneNpc);
  }
  function syncEnvIntensity(value) {
    env=value;
    cache.forEach(tune);
    npcCache.forEach(tuneNpc);
  }
  function settings(s) { setQuality((s || G.settings || {}).quality==='low'); }
  if (G.charRig && G.charRig.unsubscribe) G.charRig.unsubscribe();
  var unsub=G.on && G.on('settingsChanged',settings);
  G.charRig={
    unsubscribe:typeof unsub==='function'?unsub:function () { if (G.off) G.off('settingsChanged',settings); },
    slots:slots,JOINT_PROFILES:JOINT_PROFILES,RigBuilder:RigBuilder,
    createBuilder:function (max) { return new RigBuilder(max); },
    loftTube:loftTube,smoothBlendWeight:smoothBlendWeight,normalizeInfluences:normalizeInfluences,
    normalizeWeights:normalizeWeights,paintSlots:paintSlots,recolorRegion:recolorRegion,
    ensureUniqueColors:ensureUniqueColors,addSculptedHead:addSculptedHead,addLayeredHair:addLayeredHair,
    addPonytail:addPonytail,addArticulatedHand:addArticulatedHand,addSculptedFoot:addSculptedFoot,
    installSkin128:installSkin128,getMaterials:getMaterials,getNpcMaterial:getNpcMaterial,
    bakeNpcGeo:bakeNpcGeo,setQuality:setQuality,syncEnvIntensity:syncEnvIntensity
  };
})(typeof window==='undefined'?globalThis:window);
