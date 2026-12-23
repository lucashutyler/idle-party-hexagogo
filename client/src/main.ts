import './styles/pixel-theme.css';
import './styles/charitems.css';
import './styles/crafting.css';
import './styles/mobile-theme.css';
import './styles/combat.css';
import './styles/components.css';
import './styles/shell.css';
import './styles/toast.css';
import './styles/chat.css';
import './styles/map.css';
import './styles/hero.css';
import './styles/cosmetics.css';
import './styles/look.css';
import './styles/set-look.css';
import './styles/factions.css';
import './styles/emotes.css';
import './styles/social.css';
import './styles/codex.css';
import './styles/popups.css';
import './styles/dungeon-finder.css';
import './styles/market.css';
import './styles/arena.css';
import './styles/theme.css';
import './styles/color-vision.css';
import { fitAppToViewport } from './ui/pageZoom';
import { App } from './App';
import { initLocale } from './i18n';
import { applyColorVision } from './ui/colorVision';
import { applyGearEffects } from './ui/gearEffects';
import { applyMotion } from './ui/motion';
import { applyTextSize } from './ui/textSize';
import { startTheme } from './ui/theme';
import { registerServiceWorker } from './network/PushNotifications';
import { pushTargets } from './network/PushTargets';

applyTextSize();
applyMotion();
applyColorVision();
applyGearEffects();
startTheme();
pushTargets.start();
void initLocale().then(() => new App());
registerServiceWorker();

const viewport = window.visualViewport;
if (viewport) {
  const app = document.getElementById('app')!;
  for (const event of ['resize', 'scroll']) viewport.addEventListener(event, () => fitAppToViewport(app, viewport));
}
