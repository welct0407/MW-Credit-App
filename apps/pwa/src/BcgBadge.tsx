import {bcgBadge} from './bcg-category';
import {BcgIcon} from './BcgIcon';

/** R206 (owner, 4 December 2026; Echo BCG-UX-1 to BCG-UX-7): the borrower's BCG category (details.bcgCategory) as a
 * neutral pill at the right end of the borrower heading. Display only, not tappable; nothing at all (no placeholder, no
 * spinner, no error) for a missing, null or unknown value: the caller also leaves it out while loading or editing.
 * R207 (Echo direction A): the category icon (BcgIcon) and the label; on a phone the Collection pane shows the icon
 * alone (live-style.css), the label stays in the DOM and the pill's aria-label and title name it. */
export function BcgBadge({category,thai}:{category:unknown;thai:boolean}){
 const badge=bcgBadge(category,thai);
 if(!badge)return null;
 return <span className="borrower-bcg-badge" role="img" aria-label={badge.name} title={badge.name}><BcgIcon category={badge.category}/><span className="bcg-badge-label" aria-hidden="true">{badge.label}</span></span>;
}
