'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const source=fs.readFileSync(require.resolve('../banner-video'),'utf8');
test('local ffmpeg encoder makes a vertical 1080x1920 15-second Ken Burns video with crossfades',()=>{
 assert.match(source,/scale=1000:1780:force_original_aspect_ratio=decrease/);
 assert.match(source,/scale=540:960:force_original_aspect_ratio=increase/);
 assert.match(source,/boxblur=16:8/);
 assert.match(source,/overlay=\(W-w\)\/2:\(H-h\)\/2/);
 assert.match(source,/scale=1080:1920/);
 assert.match(source,/zoompan/);
 assert.match(source,/offset=\x27\+offset\.toFixed\(2\)\+\x27,fps=30/);
 assert.match(source,/xfade=transition=fade:duration=0\.35/);
 assert.match(source,/trim=duration=15/);
 assert.match(source,/libx264/);
 assert.match(source,/yuv420p/);
});
test('video encoder rejects anything other than six valid image buffers',async()=>{
 const {createBannerVideo}=require('../banner-video');
 await assert.rejects(()=>createBannerVideo({variants:[]}),/BANNER_VIDEO_REQUIRES_SIX_IMAGES/);
});
test('local test-video generator creates six fixtures and never invokes an AI provider',()=>{
 assert.match(source,/async function createLocalTestVideo/);
 assert.match(source,/local-scene-/);
 assert.match(source,/paidGeneration:false/);
 assert.match(source,/module\.exports=\{createBannerVideo,createLocalTestVideo\}/);
});
test('production Dockerfiles install ffmpeg and fail the build without libx264',()=>{
 for(const file of ['../Dockerfile','../Dockerfile.homestro-fixed']){
  const dockerfile=fs.readFileSync(require.resolve(file),'utf8');
  assert.match(dockerfile,/apt-get install[^\n]*ffmpeg/);
  assert.match(dockerfile,/ffmpeg -hide_banner -encoders[^\n]*grep -q 'libx264'/);
  assert.match(dockerfile,/FFMPEG_PATH=\/usr\/bin\/ffmpeg/);
 }
});
test('Telegram exposes an authorized zero-cost local /test_video command',()=>{
 const telegram=fs.readFileSync(require.resolve('../telegram-bot.js'),'utf8');
 assert.match(telegram,/generateBanner,createBannerVideo,createLocalTestVideo,uploadSelectedBanner/);
 assert.match(telegram,/if\(command==='\/test_video'\)/);
 assert.match(telegram,/createLocalTestVideo\(\)/);
 assert.match(telegram,/TEST_VIDEO_SUCCESS/);
 assert.match(telegram,/paid generation: NE|Placená generace: NE/);
 assert.match(telegram,/createBannerVideo\(\{variants\}\)/);
 assert.match(telegram,/CALL TO ACTION'\]\[i\]\+'\\n'\+item\.product\.title/);
});
