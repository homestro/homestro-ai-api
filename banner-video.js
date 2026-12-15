'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const run = promisify(execFile);

async function createBannerVideo({variants, ffmpegPath=process.env.FFMPEG_PATH||'ffmpeg'}={}) {
  if(!Array.isArray(variants)||variants.length!==6||variants.some(v=>!Buffer.isBuffer(v.buffer)||!v.buffer.length)) {
    throw new Error('BANNER_VIDEO_REQUIRES_SIX_IMAGES');
  }
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'homestro-story-'));
  try {
    const inputs=[];
    for(let i=0;i<variants.length;i++){
      const file=path.join(dir,'scene-'+(i+1)+'.png');
      await fs.writeFile(file,variants[i].buffer,{flag:'wx'});
      inputs.push(file);
    }
    const args=['-y','-hide_banner','-loglevel','error'];
    for(const file of inputs)args.push('-loop','1','-t','2.8','-i',file);
    const filters=[];
    for(let i=0;i<6;i++){
      filters.push('['+i+':v]scale=1200:1200:force_original_aspect_ratio=increase,crop=1080:1080,zoompan=z=\'min(zoom+0.0007,1.08)\':d=84:s=1080x1080:fps=30,setsar=1,format=yuv420p[v'+i+']');
    }
    let previous='v0';
    for(let i=1;i<6;i++){
      const next='xf'+i;
      const offset=(2.8-0.35)*i;
      filters.push('['+previous+'][v'+i+']xfade=transition=fade:duration=0.35:offset='+offset.toFixed(2)+'['+next+']');
      previous=next;
    }
    filters.push('['+previous+']trim=duration=15,setpts=PTS-STARTPTS,format=yuv420p[outv]');
    args.push('-filter_complex',filters.join(';'),'-map','[outv]','-an','-t','15','-r','30','-c:v','libx264','-preset','veryfast','-crf','23','-pix_fmt','yuv420p','-movflags','+faststart',path.join(dir,'story.mp4'));
    try { await run(ffmpegPath,args,{timeout:120000,maxBuffer:4*1024*1024}); }
    catch(error) {
      const detail=String(error?.stderr||error?.message||'FFMPEG_FAILED').slice(0,400);
      throw new Error('BANNER_FFMPEG_FAILED: '+detail);
    }
    const output=await fs.readFile(path.join(dir,'story.mp4'));
    if(!output.length)throw new Error('BANNER_VIDEO_OUTPUT_EMPTY');
    return output;
  } finally {
    await fs.rm(dir,{recursive:true,force:true}).catch(()=>{});
  }
}

module.exports={createBannerVideo};
