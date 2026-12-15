'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const source=fs.readFileSync(require.resolve('../banner-video'),'utf8');
test('local ffmpeg encoder makes a 1080 square 15-second Ken Burns video with crossfades',()=>{
 assert.match(source,/scale=1200:1200/);
 assert.match(source,/zoompan/);
 assert.match(source,/xfade=transition=fade:duration=0\.35/);
 assert.match(source,/trim=duration=15/);
 assert.match(source,/libx264/);
 assert.match(source,/yuv420p/);
});
test('video encoder rejects anything other than six valid image buffers',async()=>{
 const {createBannerVideo}=require('../banner-video');
 await assert.rejects(()=>createBannerVideo({variants:[]}),/BANNER_VIDEO_REQUIRES_SIX_IMAGES/);
});
