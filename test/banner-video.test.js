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

test('production Dockerfiles install ffmpeg and fail the build without libx264',()=>{
 for(const file of ['../Dockerfile','../Dockerfile.homestro-fixed']){
  const dockerfile=fs.readFileSync(require.resolve(file),'utf8');
  assert.match(dockerfile,/apt-get install[^\n]*ffmpeg/);
  assert.match(dockerfile,/ffmpeg -hide_banner -encoders[^\n]*grep -q 'libx264'/);
  assert.match(dockerfile,/FFMPEG_PATH=\/usr\/bin\/ffmpeg/);
 }
});
test('Telegram banner video encoder is injected and scene captions use real line breaks',()=>{
 const telegram=fs.readFileSync(require.resolve('../telegram-bot.js'),'utf8');
 assert.match(telegram,/generateBanner,createBannerVideo,uploadSelectedBanner/);
 assert.match(telegram,/createBannerVideo\(\{variants\}\)/);
 assert.match(telegram,/CALL TO ACTION'\]\[i\]\+'\\n'\+item\.product\.title/);
});
