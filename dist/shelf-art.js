import {icon} from './ui.js';

// One small inline drawing, tinted locally. It also works with no network on first launch.
export function emptyArt(kind){
 if(kind!=='all')return '<span class="emptyGlyph" aria-hidden="true">'+icon(kind,55)+'</span>';
 return `<svg class="folioDrawing" viewBox="0 0 308 216" fill="none" aria-hidden="true">
  <defs>
   <linearGradient id="jacket" x1="0" y1="0" x2=".94" y2="1">
    <stop stop-color="var(--art-light)"/><stop offset=".53" stop-color="var(--art-mid)"/><stop offset="1" stop-color="var(--art-dark)"/>
   </linearGradient>
   <linearGradient id="edge"><stop stop-color="#123362" stop-opacity=".42"/><stop offset=".24" stop-color="#fff" stop-opacity=".44"/><stop offset=".8" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#0a2145" stop-opacity=".23"/></linearGradient>
   <linearGradient id="pencil"><stop stop-color="#b9c5da"/><stop offset=".28" stop-color="#f6f9ff"/><stop offset=".56" stop-color="#fff"/><stop offset="1" stop-color="#c1cee0"/></linearGradient>
   <linearGradient id="pages" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#aebfd5"/><stop offset="1" stop-color="white"/></linearGradient>
   <filter id="folioShadow" x="-40%" y="-30%" width="180%" height="180%">
    <feDropShadow dx="0" dy="9" stdDeviation="8" flood-color="#173963" flood-opacity=".17"/>
    <feDropShadow dx="0" dy="2" stdDeviation="1.5" flood-color="#162342" flood-opacity=".08"/>
   </filter>
  </defs>
  <g transform="rotate(12 183 109)" filter="url(#folioShadow)">
   <rect x="129" y="34" width="105" height="138" rx="10" fill="#f0f5fa" stroke="#cbd8e8"/>
   <rect x="127" y="29" width="105" height="139" rx="10" fill="#fff" stroke="#d5dfed"/>
   <path d="M143 49h69m-69 13h70m-70 13h69m-69 13h72m-72 13h69m-69 13h72m-72 13h69m-69 13h72" stroke="#dce4f2" stroke-width="2" stroke-linecap="round"/>
   <path d="M201 29h13v37l-6.5-5-6.5 5z" fill="#ff9757"/>
  </g>
  <g transform="rotate(-12 130 113)" filter="url(#folioShadow)">
   <rect x="71" y="37" width="120" height="149" rx="12" fill="var(--art-dark)"/>
   <rect x="74" y="39" width="113" height="143" rx="10" fill="url(#pages)" stroke="#e3ebf9"/>
   <path d="M78 177h98q7 0 10-5" stroke="#adbfdb" opacity=".8"/>
   <path d="M146 166h14v28l-7-5-7 5z" fill="#ffb455"/>
   <rect x="69" y="27" width="122" height="147" rx="12" fill="url(#jacket)" stroke="var(--art-dark)" stroke-opacity=".4"/>
   <path d="M82 27h3v147h-6q-10 0-10-12V40q0-13 13-13Z" fill="url(#edge)"/>
   <path d="M86 28v145m85-146v147" stroke="#fff" stroke-opacity=".3"/>
   <path d="M175 28v145" stroke="var(--art-dark)" stroke-width="8" opacity=".6"/>
   <path d="M178 28v145" stroke="#fff" stroke-opacity=".3"/>
   <path d="M102 55h46" stroke="white" stroke-width="5" stroke-linecap="round"/>
   <path d="M102 68h29" stroke="white" stroke-opacity=".68" stroke-width="4" stroke-linecap="round"/>
   <path d="M99 134q33-22 39-39c4-10-8-9-18 8-15 26-10 39 0 31s12-20 13-12-3 13 5 6 11-10 15-6" stroke="white" stroke-opacity=".91" stroke-linecap="round" stroke-width="3.3"/>
  </g>
  <g transform="rotate(29 228 122)" filter="url(#folioShadow)">
   <rect x="221" y="48" width="14" height="127" rx="7" fill="url(#pencil)" stroke="#a8b9cd" stroke-width=".65"/>
   <path d="M221 169h14l-6 17q-1 2-2 0z" fill="url(#pencil)" stroke="#adbbcf" stroke-width=".6"/>
   <path d="M226 183h4l-1 4q-1 2-2 0z" fill="#485770"/>
   <path d="M221 61h14" stroke="#8d9bb2" stroke-width="2"/>
  </g>
 </svg>`;
}

// Layer the folder as a flat back, two sheets and a softly shaded front.
export const folderArt='<span class="folderArt" aria-hidden="true"><i></i></span>';
