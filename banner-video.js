'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const run = promisify(execFile);

const WIDTH=1080,HEIGHT=1920,DURATION=15,FPS=30;
const SCENE_COLORS=['0x142238','0x263344','0x3a2630','0x1e3540','0x332b22','0x182b27'];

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
    const args=['-y','-hide_banner','-loglevel','error','-filter_threads','1','-filter_complex_threads','1'];
    for(const file of inputs)args.push('-loop','1','-framerate',String(FPS),'-t','2.8','-i',file);
    const filters=[];
    for(let i=0;i<6;i++){
      // Keep the complete source poster legible in the foreground. A dark,
      // blurred, full-bleed copy fills the 9:16 canvas behind it.
      filters.push(
        '['+i+':v]split=2[bgsrc'+i+'][fgsrc'+i+'];'+
        '[bgsrc'+i+']scale=540:960:force_original_aspect_ratio=increase:flags=bilinear,'+
        'crop=540:960,boxblur=16:8,scale=1080:1920,eq=brightness=-0.28[bg'+i+'];'+
        '[fgsrc'+i+']scale=1000:1780:force_original_aspect_ratio=decrease:flags=bilinear,setsar=1[fg'+i+'];'+
        '[bg'+i+'][fg'+i+']overlay=(W-w)/2:(H-h)/2,'+
        'zoompan=z=\'min(zoom+0.0007,1.08)\':d=1:s='+WIDTH+'x'+HEIGHT+':fps='+FPS+
        ',setsar=1,fps=30,format=yuv420p[v'+i+']'
      );
    }
    let previous='v0';
    for(let i=1;i<6;i++){
      const next='xf'+i;
      const offset=(2.8-0.35)*i;
      filters.push('['+previous+'][v'+i+']xfade=transition=fade:duration=0.35:offset='+offset.toFixed(2)+',fps=30['+next+']');
      previous=next;
    }
    filters.push('['+previous+']trim=duration='+DURATION+',setpts=PTS-STARTPTS,format=yuv420p[outv]');
    args.push('-filter_complex',filters.join(';'),'-map','[outv]','-an','-t',String(DURATION),
      '-r',String(FPS),'-c:v','libx264','-preset','ultrafast','-tune','stillimage','-crf','24',
      '-threads','1','-x264-params','threads=1:lookahead-threads=1:sliced-threads=1',
      '-pix_fmt','yuv420p','-max_muxing_queue_size','1024','-movflags','+faststart',path.join(dir,'story.mp4'));
    try { await run(ffmpegPath,args,{timeout:180000,maxBuffer:4*1024*1024}); }
    catch(error) {
      const detail=String(error?.stderr||error?.message||'FFMPEG_FAILED').slice(0,600);
      throw new Error('BANNER_FFMPEG_FAILED: '+detail);
    }
    const output=await fs.readFile(path.join(dir,'story.mp4'));
    if(!output.length)throw new Error('BANNER_VIDEO_OUTPUT_EMPTY');
    return output;
  } finally {
    await fs.rm(dir,{recursive:true,force:true}).catch(()=>{});
  }
}

// Fully local smoke fixture: six generated PNG scenes, no Shopify, OpenAI,
// image-generation provider, publishing API, or paid credits.
async function createLocalTestVideo({
  ffmpegPath=process.env.FFMPEG_PATH||'ffmpeg',
  ffprobePath=process.env.FFPROBE_PATH||'ffprobe'
}={}) {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'homestro-video-test-'));
  try {
    const writeProbe=path.join(dir,'.write-test');
    await fs.writeFile(writeProbe,'ok',{flag:'wx'});
    await fs.unlink(writeProbe);
    const variants=[];
    for(let i=0;i<6;i++){
      const imagePath=path.join(dir,'local-scene-'+(i+1)+'.png');
      const inset=90+i*22;
      const vf='drawbox=x='+inset+':y='+inset+':w='+(1024-2*inset)+':h='+(1024-2*inset)+
        ':color=0x'+['d5a85b','75a7c7','c77d78','8cae91','a28bc2','d0c28a'][i]+':t=fill,'+
        'drawbox=x=220:y=220:w=584:h=584:color=0x101820@0.82:t=fill';
      await run(ffmpegPath,['-hide_banner','-loglevel','error','-y','-f','lavfi','-i',
        'color=c='+SCENE_COLORS[i]+':s=1024x1024:d=1','-vf',vf,'-frames:v','1',imagePath],
        {timeout:30000,maxBuffer:2*1024*1024});
      const buffer=await fs.readFile(imagePath);
      if(!buffer.length)throw new Error('TEST_IMAGE_EMPTY');
      variants.push({buffer});
    }
    const video=await createBannerVideo({variants,ffmpegPath});
    const outputPath=path.join(dir,'homestro-test-9x16.mp4');
    await fs.writeFile(outputPath,video,{flag:'wx'});
    const probe=JSON.parse((await run(ffprobePath,['-v','error','-show_entries',
      'format=duration,size:stream=codec_name,codec_type,width,height,pix_fmt',
      '-of','json',outputPath],{timeout:30000,maxBuffer:2*1024*1024})).stdout);
    const stream=(probe.streams||[]).find(x=>x.codec_type==='video');
    const duration=Number(probe.format?.duration);
    const size=(await fs.stat(outputPath)).size;
    if(!stream||stream.codec_name!=='h264'||stream.width!==WIDTH||stream.height!==HEIGHT||
      stream.pix_fmt!=='yuv420p'||!Number.isFinite(duration)||Math.abs(duration-DURATION)>0.15||size<=10000)
      throw new Error('TEST_VIDEO_SPEC_INVALID');
    return {video,stats:{writable:true,imagesGenerated:variants.length,sizeBytes:size,
      durationSeconds:duration,width:stream.width,height:stream.height,
      codec:stream.codec_name,pixelFormat:stream.pix_fmt,paidGeneration:false}};
  } finally {
    await fs.rm(dir,{recursive:true,force:true}).catch(()=>{});
  }
}

module.exports={createBannerVideo,createLocalTestVideo};
