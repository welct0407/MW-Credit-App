import type React from 'react';
// R225 B3 (UX-APPLE-NAV-02, decision 5): the More tab under 1051 px. It holds the routes that are not tabs (B5, owner: Chat first
// for a reviewer, whose Review is the tab; Management with its sections), then the controls the drawer carried: saved changes, notifications,
// About, language, install and update, sync and Sign Out. live-main.tsx passes both in, so their rules stay in one place.
export function MoreView({thai,children}:{thai:boolean;children:React.ReactNode}){
 return <section className="more-view" aria-label={thai?'เพิ่มเติม':'More'}>{children}</section>;
}
/** UX-APPLE-NAV-05 (decision 13): the environment tag beside the large and the bar title (DEV only; PROD shows none). It uses
 * the environment colour and its computed label, not the partner's theme tint. Presentational: About names the environment. */
export function EnvironmentTag(){
 return <span className="env-tag" aria-hidden="true">DEV</span>;
}
