const clean=v=>String(v||'').replace(/<[^>]*>/g,' ').replace(/[{}\\]/g,'').replace(/\bklarna\b/gi,'').replace(/\s+/g,' ').trim();
export function wrapStoryText(value,width=42,maxLines=2) {
  const lines=[];let line='';
  for(let word of clean(value).split(' ').filter(Boolean)) {
    if(word.length>width)word=word.slice(0,width-1)+'…';
    if(line&&(line+' '+word).length>width){lines.push(line);line='';if(lines.length>=maxLines)break;}
    line+=(line?' ':'')+word;
  }
  if(line&&lines.length<maxLines)lines.push(line);
  return lines.join('\\N');
}
const BANNED_HOOK=/was\s+macht\s+.{1,120}\s+im\s+alltag\s+leichter|gate\s*b14|du\s+suchst\s+eine\s+praktische\s+lösung\s+rund\s+um|\bklarna\b/i;
export function germanHook(copy={},script='') {
  const evidence=clean([copy.title,copy.description,...(copy.benefits||[]).map(x=>x?.text||x)].join(' ')).toLowerCase();
  const candidate=clean(copy.hook);
  if(candidate && !BANNED_HOOK.test(candidate))return candidate;
  if(/hund|hunde|reise|laerm|lärm|geraeusch|geräusch/.test(evidence))return 'Wird dein Hund bei Lärm unruhig?';
  if(/hund|tier|fell|haare|haar|entwirr|buerst|bürst/.test(evidence))return /hund|tier/.test(evidence)?'Tierhaare überall? Pflege wird einfacher.':'Nächtliches Haar-Chaos bei langen Haaren?';
  if(/uebersetz|übersetz|sprache|dolmetsch|reise|urlaub/.test(evidence))return 'Im Ausland sprachlos? Verständigung wird leichter.';
  if(/aufbewahr|organis|ordnung|stauraum/.test(evidence))return 'Zu wenig Ordnung? Dinge griffbereit verstauen.';
  if(/kueche|küche|kochen|schneid|kuechen|küchen/.test(evidence))return 'Küchenchaos? Diese Hilfe hält Abläufe einfach.';
  const benefit=(copy.benefits||[]).map(x=>clean(x?.text||x)).find(x=>x&&!BANNED_HOOK.test(x));
  if(benefit)return benefit.length<=92?benefit:benefit.slice(0,89).replace(/\s+\S*$/,'')+'…';
  const scripted=clean(script).split(/[.!?]/)[0];
  if(scripted&&!BANNED_HOOK.test(scripted))return scripted;
  return clean(copy.title).slice(0,92)||'Entdecke eine praktische Alltagshilfe.';
}
const stamp=t=>{const n=Math.max(0,Math.round(t*100)),h=Math.floor(n/360000),m=Math.floor(n%360000/6000),s=Math.floor(n%6000/100);return h+':'+String(m).padStart(2,'0')+':'+String(s).padStart(2,'0')+'.'+String(n%100).padStart(2,'0');};
export function storyAss(copy,script,duration) {
  const head=['[Script Info]','ScriptType: v4.00+','PlayResX: 720','PlayResY: 1280','WrapStyle: 2','ScaledBorderAndShadow: yes','',
    '[V4+ Styles]','Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    'Style: Brand,DejaVu Sans,26,&H00395413,&H00395413,&H00F4F4EF,&H00F4F4EF,-1,0,0,0,100,100,2,0,1,0,0,7,55,55,65,1',
    'Style: Head,DejaVu Sans,44,&H00395413,&H00395413,&H00F4F4EF,&H00F4F4EF,-1,0,0,0,100,100,0,0,1,0,0,8,45,45,122,1',
    'Style: Caption,DejaVu Sans,35,&H00FFFFFF,&H00FFFFFF,&H00395413,&H00395413,-1,0,0,0,100,100,0,0,3,9,0,2,55,55,315,1',
    'Style: Footer,DejaVu Sans,28,&H00395413,&H00395413,&H00F4F4EF,&H00F4F4EF,-1,0,0,0,100,100,0,0,1,0,0,2,55,55,210,1','',
    '[Events]','Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text'];
  const events=[],add=(start,end,style,text)=>events.push('Dialogue: 0,'+stamp(start)+','+stamp(end)+','+style+',,0,0,0,,'+text);
  add(0,duration,'Brand','HOMESTRO');add(0,duration,'Footer','homestro.de');
  const benefits=(copy.benefits||[]).map(x=>clean(x.text||x)).filter(Boolean);
  const evidence=clean([copy.title,copy.description,...benefits].join(' ')).toLowerCase();
  const hook=germanHook(copy,script);
  const headlines=[hook,benefits[0]||copy.title,benefits[1]||copy.title,'Jetzt bei Homestro entdecken'];
  const boundaries=[0,duration*.22,duration*.47,duration*.74,duration];
  headlines.forEach((s,i)=>add(boundaries[i],boundaries[i+1],'Head',wrapStoryText(s,24,2)));
  return head.concat(events).join('\n')+'\n';
}
