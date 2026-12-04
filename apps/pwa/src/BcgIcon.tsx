import type {ReactElement} from 'react';
import type {BcgCategory} from './bcg-category';

/** R207 (owner, 4 December 2026: "Approved, go with A"; Echo direction A): the BCG category icon, a dark round-stroke glyph
 * on a tinted circle (amber Star, green Cash Cow, blue Question Mark, warm grey Dog, white with a dashed ring Unclassified).
 * Inline so it follows the CSS (.bcg-icon sizes it) and needs no request offline; decorative (aria-hidden), the badge
 * carries the name. 24px grid, drawn from Echo's approved SVG files. */
const glyph={strokeWidth:1.35,strokeLinecap:'round',strokeLinejoin:'round'} as const;
const scale='matrix(1.3 0 0 1.3 -3.6 -3.6)';
const icons:Record<BcgCategory,ReactElement>={
 star:<><circle cx="12" cy="12" r="11" fill="#f0bb45"/><g transform={scale}><g stroke="#5c3b00" {...glyph}><path d="M12 5.8L13.7 10.05L18.28 10.36L14.76 13.3L15.88 17.74L12 15.3L8.12 17.74L9.24 13.3L5.72 10.36L10.3 10.05Z" fill="#fff" fillOpacity="0.55"/></g></g></>,
 cash_cow:<><circle cx="12" cy="12" r="11" fill="#a9d8b5"/><g transform={scale}><g stroke="#174d2b" {...glyph}><path d="M8.3 9.2h7.4v4.6a3.7 3.7 0 0 1-7.4 0z" fill="#fff" fillOpacity="0.55"/><path d="M8.3 9.2C6.6 9.2 5.8 8 5.8 6.6M15.7 9.2c1.7 0 2.5-1.2 2.5-2.6M8.3 10.6H5.9M15.7 10.6h2.4" fill="none"/><path d="M10 15.4h4" fill="none"/></g><circle cx="10.4" cy="11.4" r="0.85" fill="#174d2b"/><circle cx="13.6" cy="11.4" r="0.85" fill="#174d2b"/></g></>,
 question_mark:<><circle cx="12" cy="12" r="11" fill="#d3e3f6"/><g transform={scale}><g stroke="#1b4a86" {...glyph}><path d="M9.6 9.6a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1.1.9-1.1 1.6v.6" fill="none"/></g><circle cx="12" cy="16.7" r="1" fill="#1b4a86"/></g></>,
 dog:<><circle cx="12" cy="12" r="11" fill="#efe6dc"/><g transform={scale}><g stroke="#4f3a2a" {...glyph}><path d="M9.6 7.6h4.8l1 3.2v3.4l-1.6 3.4h-3.6l-1.6-3.4v-3.4z" fill="#fff" fillOpacity="0.55"/><path d="M9.6 7.6C7.6 7.6 6.6 8.6 6.4 10.6l-.3 3.6c.9.6 1.9.4 2.5-.6l1-2.5zM14.4 7.6c2 0 3 1 3.2 3l.3 3.6c-.9.6-1.9.4-2.5-.6l-1-2.5z" fill="#4f3a2a"/><path d="M10.9 14.4h2.2L12 15.7z" fill="#4f3a2a"/><path d="M11.4 17.6v.9a.6.6 0 0 0 1.2 0v-.9" fill="none"/></g><circle cx="10.75" cy="11" r="0.75" fill="#4f3a2a"/><circle cx="13.25" cy="11" r="0.75" fill="#4f3a2a"/></g></>,
 unclassified:<><circle cx="12" cy="12" r="11" fill="#fff" stroke="#8a8f94" strokeWidth="1.2" strokeDasharray="2.4 2"/><g transform={scale}><g stroke="#5f6368" {...glyph}><path d="M8.6 12h6.8" fill="none"/></g></g></>,
};
export function BcgIcon({category}:{category:BcgCategory}){
 return <svg className="bcg-icon" data-category={category} viewBox="0 0 24 24" aria-hidden="true" focusable="false">{icons[category]}</svg>;
}
