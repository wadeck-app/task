import React from 'react';

export interface ActionPlacement {
	/** How the buttons of the page actions are drawn where they are now. */
	buttons: 'labelled' | 'icon';
	/** The actions to draw on top of the sidebar, or null when they live elsewhere. */
	sideActions: React.ReactNode;
}

export const ActionPlacementContext = React.createContext<ActionPlacement | null>(null);
