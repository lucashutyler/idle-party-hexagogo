import type { Screen } from './ScreenManager';
import { WorldScreenPage } from './worldScreenParts';
import type { WorldScreenButton, WorldScreenView } from './worldScreenParts';
import { getSession } from '../network/AuthClient';
import { openWorld, rememberHome, rememberedHome, showPass } from '../network/worldVisits';
import type { GuestPass } from '../network/worldVisits';
import { t, tHtml } from '../i18n';

/** Where a guest arrives with the pass from the address, and where one who is signed out here finds the way home. */
export class VisitScreen implements Screen {
  private readonly page: WorldScreenPage;
  private pass = '';

  constructor(containerId: string, private readonly on: { entered: () => void; signIn: () => void }) {
    const el = document.getElementById(containerId);
    if (!el) throw new Error(`Screen container #${containerId} not found`);
    this.page = new WorldScreenPage(el, (act) => { void this.act(act); });
  }

  onActivate(): void {}

  onDeactivate(): void {}

  async arrive(pass: string): Promise<void> {
    this.pass = pass;
    this.page.say('');
    this.page.show({ title: t('worlds.visit.title'), text: [tHtml('worlds.visit.looking')], buttons: [] });
    const [answer, session] = await Promise.all([showPass(pass, false), getSession().catch(() => null)]);
    if ('guest' in answer) {
      const { guest } = answer;
      rememberHome(guest);
      const other = session?.username && session.username !== guest.username ? session.username : undefined;
      this.page.show(arrivalView(guest, other));
    } else if (answer.problem === 'gone') {
      // Their link was used, by this browser for one: a second tap or a reload.
      if (session?.visiting) this.on.entered();
      else this.page.show(this.deadLink());
    } else {
      this.failed(answer.message);
    }
  }

  /** For somebody who isn't signed in here but came as a guest before. False when nobody did. */
  offerWayHome(): boolean {
    const home = rememberedHome();
    if (!home) return false;
    this.page.say('');
    this.page.show({
      title: t('worlds.visit.signedOut'),
      text: [tHtml('worlds.visit.from', { world: home.homeName })],
      buttons: [homeButton(home.homeName, 'main'), { act: 'signIn', label: t('worlds.visit.signIn', { world: home.worldName }), look: 'link' }],
    });
    return true;
  }

  private deadLink(): WorldScreenView {
    const home = rememberedHome();
    return {
      title: t('worlds.visit.title'),
      text: [tHtml('worlds.visit.gone')],
      buttons: [...(home ? [homeButton(home.homeName, 'main')] : []), { act: 'signIn', label: t('login.signIn'), look: 'link' }],
    };
  }

  private failed(message = t('worlds.visit.failed')): void {
    this.page.show({ title: t('worlds.visit.title'), text: [], buttons: [{ act: 'again', label: t('worlds.visit.again'), look: 'main' }] });
    this.page.say(message);
  }

  private async act(act: string): Promise<void> {
    if (act === 'signIn') this.on.signIn();
    if (act === 'home') openWorld(rememberedHome()?.homeUrl);
    if (act === 'again') await this.arrive(this.pass);
    if (act !== 'enter') return;
    this.page.show({ title: t('worlds.visit.title'), text: [tHtml('worlds.visit.entering')], buttons: [] });
    const answer = await showPass(this.pass, true);
    if ('guest' in answer) this.on.entered();
    else if (answer.problem === 'gone') await this.arrive(this.pass);
    else this.failed(answer.message);
  }
}

function homeButton(homeName: string, look: WorldScreenButton['look']): WorldScreenButton {
  return { act: 'home', label: t('worlds.goTo', { world: homeName }), look };
}

export function arrivalView({ username, worldName }: Pick<GuestPass, 'username' | 'worldName'>, signsOut?: string): WorldScreenView {
  return {
    title: t('worlds.visit.title'),
    text: [
      tHtml('worlds.visit.ask', { world: worldName, name: username }),
      ...(signsOut ? [tHtml('worlds.visit.signsOut', { name: signsOut })] : []),
    ],
    buttons: [{ act: 'enter', label: t('worlds.visit.enter', { world: worldName }), look: 'main' }],
  };
}
