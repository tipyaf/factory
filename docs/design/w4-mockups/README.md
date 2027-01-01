# Mockups of the W4 screens

Status: **the design of the W4 screens** (lot 4.1). On 2026-12-30 the user settled the ten choices below, after four earlier decisions of the same day: four simple steps on the board with the eight technical steps in the detail, buttons and states in French and English, at most 10 molecules, no CSS in the application. Later the same day the user decided the last three screens: the notifications, the conversation and the autonomy.

[`index.html`](index.html) is the only source: one page, no package, no build. Open it in a browser. Colours, spacing and text sizes are copied from [`tokens.json`](../../design-system/tokens.json); the pieces are those of [ADR-0075](../../decisions/ADR-0075-component-library.md) and of its [study](../../analyses/component-library-study.md). The layouts follow [ADR-0049](../../decisions/ADR-0049-ui-direction-cockpit-board.md) and [ADR-0050](../../decisions/ADR-0050-responsive-ui-smartphone.md) (390, 768, 1024 and 1440 px): one code for desktop, tablet and mobile, with one threshold between the narrow and the medium layout, 768 px.

All the data is invented: the bookshop "Librairie du Canal", its user "Camille", the requests, the amounts, the thresholds.

## How to read the mockup
The dark bar at the top is not part of the application. It gives the list of screens and the settings: state, size, colours, language, and "Montrer les pièces", which outlines the molecules.

The screens contain no `class=` and no `style=`: everything comes from library pieces. This is the rule "no CSS in the application", tried on every screen.

## Decisions of the user (2026-12-30)
The mockup shows only what was chosen.

| # | Subject | Decision | Left out | Why |
|---|---|---|---|---|
| 1 | How the factory speaks to the user | "Vous" | "Tu" | Works for any user, also in a company |
| 2 | Checks and going online on the board | Inside "En construction": "Terminé" means online | Inside "Terminé" | "Done" never hides work that can still fail |
| 3 | Page at opening | The board, with a notice of what changed | The summary of the absence | The board is always useful; the summary is one click away |
| 4 | Information panel on a computer | Open; a button closes it | Closed at first | What waits for the user is seen without a click |
| 5 | Request numbers | Shown, small | Hidden | Useful to name a request in a message; takes little room |
| 6 | Answering a question | One click, then 10 seconds to cancel | Choose, then confirm | Faster, and a mistake can be undone |
| 7 | Reading a document | Over the page | Full page | The place in the page is kept |
| 8 | Cost | In the request and the summary only | Also on the board cards | The board stays calm |
| 9 | "Plan" page | In the menu, for everyone | In Account, for developers | Everyone can see what comes next |
| 10 | Changing an answer already sent | Possible as long as the factory has not used it | No change once sent | A mistake seen late can still be corrected, and work already done is not undone |

### The states of an answer (decisions 6 and 10)
| State | What the user can do | How to see it in the mockup |
|---|---|---|
| Leaving (10 seconds) | Cancel, or send now | Click an answer |
| Sent, not used yet | Change it: the answer is taken back and the question is open again | "État": "Réponse envoyée, encore modifiable" |
| Used by the factory | Nothing on this answer; the text says why and leads to a new request | "État": "Réponse utilisée, non modifiable" |

The two settings are offered on "To handle" (first question) and on a request that has a question. The user decided the rule; the wording and the link to a new request are proposals of the mockup.

### The last three screens
| Screen | Decision of the user | Lot |
|---|---|---|
| Notifications | Yes, through the service worker, only when the factory needs the person. The choices "also when a request is done" and "a summary each morning" of the first drawing are gone, and so are the steps to install the page on a phone | 4.18 |
| Conversation | In W4. Annotations on mockups stay in W5 | 4.16 |
| Autonomy | One setting for each step, as drawn. The design and the final acceptance stay with the user. The drawing locks the design, and shows no step for the final acceptance: lots 4.14 and 4.15 add it | 4.14, 4.15 |

Two details of the notifications screen are proposals of the mockup, not decisions: the quiet hours, and one switch for each device.

## What was checked
- Every screen, state, width and language draws without an error, without a missing text and without a duplicate id (script).
- 17 screens at 390, 768, 1024 and 1440 px, light and dark, French and English, in every state (1504 views, 2026-12-30): no text under a contrast of 4.5:1 (disabled buttons left out), no touch target under 44 px at 390 px, no overflow and no cut text. The four columns of the board scroll sideways at 768 px, as ADR-0050 says.
- No word broken over two lines at 768, 834, 900, 1024, 1279, 1280 and 1440 px, normal state. The dialogs and drawers fit at 768 px.
- Dialogs keep the focus, close with Escape and give the focus back; the search works with the keyboard.
- **Not checked**: the Tab order by hand, a screen reader, a real phone, Safari.

## Findings for the build
1. **"A molecule holds atoms only" needs one precision.** `Dialog` receives a `Field`, `Section` receives `ListRow`: this is free content, not a dependency. Proposal: the check counts what a molecule imports or names, not what it receives as free content. Otherwise the rule refuses these screens.
2. **The 10 seconds to cancel an answer are short for some people** (WCAG 2.2.1). Decision 10 answers this: the answer can still change after sending. The specs must say which event makes an answer "used", and the server must refuse a change that arrives after it: the page then shows the "used" state, never a silent loss.
3. **Factory stopped**: no document says what the real page can still show then. The mockup assumes that reading works and writing does not. To settle in the specs.
4. **The strip of eight steps needs 840 px.** With less, its words break: at 768 px, and at 1280 px beside the open panel. It then shows two rows of four, by a container query and not by a second threshold.
5. **Font**: the mockup loads nothing from the network. It shows Inter when the machine has it, else the system font. The checks above were made while it still loaded Inter from Google Fonts, and were not made again. The application must serve Inter itself (SEC-063).
6. **Icons** were redrawn for the mockup. The build copies the Lucide originals with their licence.
7. **Numbers on the autonomy screen** (20 requests, 10 releases) are invented; nothing was measured.
8. **Molecules**: 9 of the 10 places are used.
9. **Notifications**: three points are left to the specs of lot 4.18, in [03-waves.md](../../bootstrap/03-waves.md#lots-of-w4-proposed-2026-12-30): the push key is a new secret, the daily anchor of SEC-132 would arrive on the same Mac, and a stopped factory cannot send its own message.

## Which screens use each molecule
Read from the drawings, for the check asked by the study. `Notice` is everywhere because the states "connection lost", "stopped" and "error" use it. The reader opens over the request, so only its own pieces are counted. The board counts `Field`, `ListRow` and `SearchList` through the information panel and the search, which any page can open. Every molecule has at least two screens, as the study requires.

| Molecule | Screens | Views |
|---|---|---|
| DataTable | Request, Summary, Plan | 3 |
| Dialog | To handle, Approve a plan, Account | 3 |
| EmptyState | Board, To handle, Summary, Plan, Page not found | 5 |
| Field | Board, Request, To handle, Approve a plan, New request, Plan, Account, Conversation | 8 |
| ListRow | Board, Request, To handle, Summary, Plan, Account, Notifications, Autonomy | 8 |
| Notice | every screen | 15 |
| SearchList | Board, Search (phone tab) | 2 |
| Section | Request, To handle, Approve a plan, Reader, Summary, Plan, Account, Conversation, Notifications, Autonomy | 10 |
| Steps | Board, Request | 2 |

## Screens
Every screen after sign-in also has these states: loading, error (with an opaque code, SEC-067), connection lost and factory stopped (reading stays, writing is off and says why). They are not repeated below.

The tables of texts leave out the invented sample content.

The frame and these states use the atoms AppFrame, Button, Card, CounterBadge, Icon, Inline, Link, Loading, Menu, NavItem, Stack, StatusBadge, Text and the molecule Notice. Each screen below lists what it adds.

### Sign-in
Address: `#signin`

- **Purpose**: Enter with an account the factory already knows, or understand why it is refused.
- **Molecules**: Notice.
- **Atoms**: AppFrame, Button, Card, Icon, Loading, Stack, Text.
- **States**: loading, refused, too many attempts, session ended. The refusal is the same sentence whatever the reason (SEC-047).

| French | English |
|---|---|
| Connexion impossible | Could not sign you in |
| Vérifiez le compte choisi, puis réessayez. Si cela continue, demandez à la personne qui gère la factory. | Check the account you chose, then try again. If it goes on, ask the person who runs the factory. |
| Trop d'essais | Too many tries |
| Attendez 15 minutes avant de réessayer. | Wait 15 minutes before you try again. |
| Votre session est terminée | Your session has ended |
| Reconnectez-vous pour reprendre où vous en étiez. | Sign in again to go on where you were. |
| Connectez-vous pour suivre vos demandes et répondre aux questions. | Sign in to follow your requests and answer questions. |
| Continuer avec GitHub | Continue with GitHub |
| Continuer avec Google | Continue with Google |
| La factory lit seulement votre nom et votre adresse e-mail. Elle ne voit jamais votre mot de passe. | The factory only reads your name and e-mail address. It never sees your password. |
| Connexion en cours… | Signing you in… |

### Board
Address: `#board`

- **Purpose**: See at a glance where each request is and which ones need the user. Four steps; on a phone, one step at a time.
- **Molecules**: EmptyState, Field, ListRow, SearchList, Steps.
- **Atoms**: DateTime, Disclosure, Grid, Label, OptionList, Overlay, ScrollArea, SegmentBar, TextInput, ToggleGroup.
- **States**: empty, filter All / Yours / Blocked, notice of what changed since the last visit (can be closed). Shared overlays drawn here: search and, at 768 and 1024 px, the information panel.

| French | English |
|---|---|
| La factory écrit le projet avec vous. | The factory writes the plan with you. |
| En préparation | In preparation |
| Découpage, plan technique, description détaillée. | Splitting, technical plan, detailed description. |
| En construction | Being built |
| Construction, vérifications, mise en ligne. | Building, checks, going online. |
| En ligne, visible par vos clients. | Online, visible to your customers. |
| Aucune demande pour l'instant | No request yet |
| Décrivez ce que vous voulez avec vos mots. La factory pose ses questions, puis construit. | Describe what you want in your own words. The factory asks its questions, then builds. |
| Depuis votre dernière visite. Demandes terminées : {a}. Demandes bloquées : {b}. | Since your last visit. Requests done: {a}. Requests blocked: {b}. |
| Filtrer | Filter |
| Tout | All |
| À vous | Yours |
| Étapes | Steps |
| Parties faites : {a} sur {b} | Parts done: {a} of {b} |
| étape {a} sur {b} | step {a} of {b} |
| Tableau des demandes | Board of requests |

### Request
Address: `#request-142`

- **Purpose**: Know where one request is, what stops it and what it costs. The eight steps, the parts, the decisions made without the user, the documents.
- **Molecules**: DataTable, Field, ListRow, Section, Steps.
- **Atoms**: DateTime, DetailList, Disclosure, Label, ScrollArea, SegmentBar, Table, TextInput.
- **States**: blocked by a question, blocked by a refused check, waiting for approval, in preparation, done; answer not given, leaving, sent and still changeable, used and no longer changeable; step chosen in the strip.

| French | English |
|---|---|
| Où en est la demande | Where the request is |
| Les huit étapes | The eight steps |
| Étape {n} sur 8 : {l} | Step {n} of 8: {l} |
| Parties | Parts |
| Documents | Documents |
| Temps et coût | Time and cost |
| Temps et coût par étape | Time and cost per step |
| Étape | Step |
| Durée | Duration |
| Cette demande | This request |
| {a} sur {b} prévus | {a} of {b} planned |
| Vous pouvez en parler avec la factory | You can talk it over with the factory |
| Précisez votre idée en quelques messages. | Settle your idea in a few messages. |
| Ouvrir la conversation | Open the conversation |
| La demande n'est pas encore découpée. | The request is not cut into parts yet. |
| Connu après le découpage | Known after the splitting |
| Le projet attend votre accord | The plan waits for your approval |
| Lisez ce qui sera construit, puis validez ou demandez un changement. | Read what will be built, then approve it or ask for a change. |

### To handle
Address: `#inbox`

- **Purpose**: Handle in one place everything that waits for the user: alerts, questions, approvals, decisions to object to.
- **Molecules**: Dialog, EmptyState, Field, ListRow, Section.
- **Atoms**: Disclosure, Grid, Label, Overlay, TextInput.
- **States**: empty; question: open, own answer refused when empty, leaving in 10 seconds, sent and still changeable, used and no longer changeable; decision: objected to, objection cancelled; alert read. Dialog: object.

| French | English |
|---|---|
| Ce qui a besoin de vous, le plus urgent d'abord. | What needs you, the most urgent first. |
| Rien ne vous attend | Nothing waits for you |
| La factory continue seule. Vous pouvez fermer cette page. | The factory goes on by itself. You can close this page. |
| Alertes | Alerts |
| Le {d}. {x} | {d}. {x} |
| J'ai compris | Understood |
| Questions | Questions |
| À valider | To approve |
| Projet écrit, environ 2 minutes de lecture | Plan written, about 2 minutes to read |
| La factory a tranché ces points de détail. Vous pouvez les contester, même plus tard. | The factory settled these details. You can object to them, even later. |
| Contester cette décision ? | Object to this decision? |
| Ce qui va se passer | What will happen |
| Que préférez-vous ? | What do you prefer? |

### Approve a plan
Address: `#validate-147`

- **Purpose**: Read in plain words what will be built and what will not, then approve or ask for a change.
- **Molecules**: Dialog, Field, Section.
- **Atoms**: Disclosure, DocumentView, Label, Overlay, TextInput.
- **States**: approved, remarks sent, the plan changed while it was being read (approval off until it is read again). Dialogs: approve, ask for a change.

| French | English |
|---|---|
| Projet écrit le {d}. Rien n'est construit avant votre accord. | Plan written on {d}. Nothing is built before you approve. |
| Le projet | The plan |
| Coût prévu : {c}. Durée prévue : environ un jour et demi. | Planned cost: {c}. Planned time: about a day and a half. |
| Lire le texte complet | Read the full text |
| Valider le projet | Approve the plan |
| Demander un changement | Ask for a change |
| Valider ce projet ? | Approve this plan? |
| La factory commence aussitôt. Coût prévu : {c}. | The factory starts at once. Planned cost: {c}. |
| Vous pourrez encore demander un changement, mais il faudra refaire une partie du travail. | You can still ask for a change later, but part of the work will be done again. |
| Que faut-il changer ? | What must change? |
| La factory reprend le projet et vous le présente à nouveau. | The factory reworks the plan and shows it to you again. |
| Le projet a changé pendant votre lecture | The plan changed while you were reading |
| Nouveau : l'adresse du client est effacée après 30 jours, et non 90. Relisez avant de valider. | New: the address of the customer is erased after 30 days, not 90. Read it again before you approve. |
| J'ai relu | I have read it again |

### New request
Address: `#new`

- **Purpose**: Describe a need in one's own words. The kind of request is optional and starts at "I do not know".
- **Molecules**: Field.
- **Atoms**: FieldMessage, Label, RadioGroup, TextInput.
- **States**: missing description (message beside the field), sent.

| French | English |
|---|---|
| Écrivez comme vous parlez. La factory pose ensuite ses questions. | Write as you speak. The factory asks its questions afterwards. |
| Que voulez-vous ? | What do you want? |
| Exemple : « Je voudrais que les clients puissent offrir un livre. » | Example: "I would like customers to be able to offer a book." |
| Pourquoi ? (facultatif) | Why? (optional) |
| Ce que cela change pour vous ou pour vos clients. | What it changes for you or your customers. |
| De quoi s'agit-il ? | What is it about? |
| Je ne sais pas | I do not know |
| La factory le détermine pour vous. | The factory works it out for you. |
| Une nouveauté | Something new |
| Une amélioration | An improvement |
| Un problème à corriger | A problem to fix |
| Envoyer la demande | Send the request |
| Abandonner | Discard |

### Reader
Address: `#doc-spec-142`

- **Purpose**: Read a document or a change without leaving the page: the plain summary first, then the English reference text, or the changed files.
- **Molecules**: Section.
- **Atoms**: Button, CodeView, CounterBadge, Disclosure, DocumentView, Inline, Link, Overlay, Stack, Text.
- **States**: over the page (sheet), full screen on a phone. Reference text and files closed at first.

| French | English |
|---|---|
| {a} · mis à jour le {d} | {a} · updated on {d} |
| Texte de référence (en anglais) | Reference text |
| Les agents suivent ce texte. Le résumé au-dessus dit la même chose avec des mots simples. | Agents follow this text. The summary above says the same in plain words. |
| Fichiers modifiés (pour les développeurs) | Changed files (for developers) |
| {a} lignes ajoutées, {b} retirées | {a} lines added, {b} removed |
| Revenir à la décision | Back to the decision |

### Summary
Address: `#away`

- **Purpose**: Know in one minute what happened while the user was away: done, blocked, decided without them, cost.
- **Molecules**: DataTable, EmptyState, ListRow, Section.
- **Atoms**: DateTime, DetailList, Disclosure, Grid, Select, Table.
- **States**: empty; period: last visit, 24 hours, 7 days.

| French | English |
|---|---|
| Pendant votre absence | While you were away |
| Du {a} à maintenant. | From {a} to now. |
| Depuis ma dernière visite | Since my last visit |
| Depuis 24 heures | Last 24 hours |
| Depuis 7 jours | Last 7 days |
| Rien de nouveau | Nothing new |
| Rien n'a changé depuis votre dernière visite. | Nothing has changed since your last visit. |
| Points qui vous attendent : {n} | Points that wait for you: {n} |
| Les traiter | Handle them |
| Demandes terminées | Requests done |
| Demandes bloquées | Requests blocked |
| Décisions prises sans vous | Decisions made without you |
| Dépensés, pour {p} prévus | Spent, {p} planned |
| Coût par demande | Cost per request |
| Demande | Request |

### Plan
Address: `#plan`

- **Purpose**: See the waves, their lots with dates and state, and the open questions.
- **Molecules**: DataTable, EmptyState, Field, ListRow, Section.
- **Atoms**: DateTime, DetailList, Disclosure, Label, SegmentBar, Table, TextInput.
- **States**: empty.

| French | English |
|---|---|
| Une vague réunit les demandes qui vont ensemble. Un lot est un morceau de la vague. | A wave groups the requests that belong together. A lot is a piece of the wave. |
| Pas encore de plan | No plan yet |
| Le plan apparaît dès que deux demandes doivent se suivre. | The plan appears as soon as two requests must follow each other. |
| Vague {n} : {l} | Wave {n}: {l} |
| Lots terminés : {a} sur {b} | Lots done: {a} of {b} |
| Lot | Lot |
| État | State |
| Demandes | Requests |
| Dates | Dates |
| Toutes en ligne | All online |
| À écrire | To be written |
| Questions ouvertes | Open questions |

### Account
Address: `#account`

- **Purpose**: Choose the language and the colours, see the signed-in devices, sign out.
- **Molecules**: Dialog, Field, ListRow, Section.
- **Atoms**: DetailList, Disclosure, FieldMessage, Label, Overlay, Select, ToggleGroup.
- **States**: device signed out. Dialogs: sign a device out, sign out.

| French | English |
|---|---|
| Vous | You |
| Nom | Name |
| Connexion | Sign-in |
| Adresse | Address |
| Affichage | Display |
| Langue | Language |
| Les questions et les résumés suivent cette langue. Les documents de référence restent en anglais. | Questions and summaries follow this language. Reference documents stay in English. |
| Couleurs | Colours |
| Comme l'appareil | Same as the device |
| Clair | Light |
| Sombre | Dark |
| Appareils connectés | Signed-in devices |
| Déconnecter | Sign out |
| Se déconnecter ? | Sign out? |
| La factory continue son travail sans vous. | The factory goes on working without you. |
| Déconnecter cet appareil ? | Sign this device out? |
| Il faudra s'y connecter à nouveau. | You will have to sign in on it again. |

### Search (phone tab)
Address: `#search`

- **Purpose**: Find a request, a page or a document. On a computer the same list opens over the page with Ctrl K.
- **Molecules**: SearchList.
- **Atoms**: OptionList, TextInput.
- **States**: open requests first, results, no result.

| French | English |
|---|---|
| Vos demandes ouvertes apparaissent d'abord. | Your open requests come first. |

### More (phone tab)
Address: `#more`

- **Purpose**: Reach the pages that have no tab on a phone.
- **Molecules**: none of its own.
- **Atoms**: those of the frame.
- **States**: none of its own.

### Page not found
Address: `#nope`

- **Purpose**: Say that the link is old and lead back to the board.
- **Molecules**: EmptyState.
- **Atoms**: those of the frame.
- **States**: none of its own.

| French | English |
|---|---|
| Page introuvable | Page not found |
| Cette page n'existe pas ou plus | This page does not exist any more |
| Le lien est peut-être ancien. | The link may be old. |

### Conversation
Address: `#conversation-145`

- **Purpose**: Settle a request in a few messages, with what the factory understood beside them.
- **Molecules**: Field, Section.
- **Atoms**: DetailList, Disclosure, Grid, Label, TextInput.
- **States**: question open, answered, message sent, empty message refused.

| French | English |
|---|---|
| Pour qui | For whom |
| Les clients du site | Customers of the site |
| Paiement | Payment |
| En ligne, avant le retrait | Online, before the pick-up |
| Prévenir le client | Tell the customer |
| Un message quand la commande est prête | One message when the order is ready |
| Garde de la commande | Order kept for |
| Je voudrais que les gens commandent en ligne et passent prendre leurs livres. | I would like people to order online and come to pick up their books. |
| Compris. Est-ce qu'ils paient en ligne ou à la caisse ? | Understood. Do they pay online or at the till? |
| En ligne, c'est plus simple. | Online, it is simpler. |
| Votre message | Your message |
| Ce que la factory a compris | What the factory understood |
| Il reste un point à préciser. | One point is left to settle. |
| Conversation pour préciser la demande. | Conversation to settle the request. |
| La demande | The request |

### Notifications
Address: `#notifications`

- **Purpose**: Let the factory tell the user when it needs them, know in which cases, and see the message.
- **Molecules**: ListRow, Section.
- **Atoms**: Disclosure, Grid, Switch.
- **States**: on for this device, off (no message at all), quiet hours. The text of a message stays generic (SEC-079).

| French | English |
|---|---|
| La factory vous prévient seulement quand elle a besoin de vous. | The factory tells you only when it needs you. |
| Me prévenir sur cet appareil | Tell me on this device |
| La première fois, votre navigateur vous demande l'autorisation. | The first time, your browser asks for your permission. |
| Quand vous êtes prévenu | When you are told |
| Une question bloque une demande. | A question blocks a request. |
| Un projet attend votre accord. | A plan waits for your approval. |
| La factory s'est arrêtée. | The factory has stopped. |
| Une alerte de sécurité. | A security alert. |
| Le reste vous attend dans la page, sans message. | Everything else waits for you in the page, with no message. |
| Silence de 20 h à 8 h | Silence from 20:00 to 8:00 |
| Les alertes de sécurité passent quand même. | Security alerts still come through. |
| Le message que vous recevrez | The message you will get |
| Factory · maintenant | Factory · now |
| Une question attend votre réponse | A question waits for your answer |
| Ouvrez la factory pour la lire. | Open the factory to read it. |
| Le message ne dit jamais de quoi il s'agit : il passe par des services extérieurs. | The message never says what it is about: it goes through outside services. |

### Autonomy
Address: `#autonomy`

- **Purpose**: Choose what the factory does without waiting, one step at a time, and read in one sentence what that means.
- **Molecules**: ListRow, Section.
- **Atoms**: Disclosure, Grid, RadioGroup, Slider.
- **States**: three profiles, custom settings; a step not earned yet cannot go higher; design and the final check are locked.

| French | English |
|---|---|
| Me demander | Ask me |
| Me prévenir | Tell me |
| Faire seule | Do it alone |
| Ce que la factory peut faire sans vous attendre. | What the factory may do without waiting for you. |
| Ce qui se passera sans vous | What will happen without you |
| Seule : {l}. | Alone: {l}. |
| En vous prévenant : {l}. | Telling you: {l}. |
| Après votre accord : {l}. | After your approval: {l}. |
| Réglage général | General setting |
| Prudent | Careful |
| Elle vous demande à chaque étape. | It asks you at each stage. |
| Équilibré | Balanced |
| Elle avance seule sur les détails et vous prévient des choix. | It moves alone on details and tells you about choices. |
| Autonome | On its own |
| Elle avance seule partout où elle l'a mérité. | It moves alone wherever it has earned it. |
| Étape par étape | Stage by stage |
| Toujours avec votre accord. | Always with your approval. |
| « Faire seule » s'ouvrira après 20 demandes sans erreur. Aujourd'hui : 12. | "Do it alone" opens after 20 requests without error. Today: 12. |
| Les autres positions s'ouvriront après 10 mises en ligne sans retour en arrière. Aujourd'hui : 4. | The other positions open after 10 releases without going back. Today: 4. |
| Toujours faite par un second agent. Elle ne peut pas être retirée. | Always done by a second agent. It cannot be removed. |
| Protections toujours actives | Protections that are always on |
| Les agents lancés par la factory ne peuvent pas lire ses codes d'accès. | The agents that the factory starts cannot read its access codes. |
| Une dépense qui s'emballe arrête le travail et vous prévient. | Spending that runs away stops the work and tells you. |
| Rien n'est supprimé pour toujours sans votre accord. | Nothing is deleted for ever without your approval. |

## Shared wording
Texts that more than one screen shows: the frame, the information panel, the status words, the common states.

| French | English | Screens |
|---|---|---|
| Terminé | Done | every screen after sign-in |
| Tableau | Board | every screen after sign-in |
| Nouvelle demande | New request | every screen after sign-in |
| Bloqué | Blocked | every screen after sign-in |
| En cours | Running | every screen after sign-in |
| Vous attend | Waiting on you | every screen after sign-in |
| Pas commencé | Not started | every screen after sign-in |
| La factory travaille | The factory is working | every screen after sign-in |
| Compte de {u} | Account of {u} | every screen after sign-in |
| Compte et réglages | Account and settings | every screen after sign-in |
| à traiter | to handle | every screen after sign-in |
| Se déconnecter | Sign out | every screen after sign-in |
| À traiter | To handle | every screen after sign-in |
| Résumé | Summary | every screen after sign-in |
| Plan | Plan | every screen after sign-in |
| Autonomie | Autonomy | every screen after sign-in |
| Notifications | Notifications | every screen after sign-in |
| Compte | Account | every screen after sign-in |
| Informations | Information | every screen after sign-in |
| Ouvertes | Open | every screen after sign-in |
| Rechercher | Search | every screen after sign-in |
| Plus | More | every screen after sign-in |
| Menu du téléphone | Phone menu | every screen after sign-in |
| Chargement… | Loading… | every screen after sign-in |
| Cette page n'a pas pu s'afficher | This page could not be shown | every screen after sign-in |
| Votre travail n'est pas perdu. Réessayez dans un instant. Si cela continue, donnez ce code : {c}. | Your work is not lost. Try again in a moment. If it goes on, give this code: {c}. | every screen after sign-in |
| Réessayer | Try again | every screen after sign-in |
| Connexion perdue | Connection lost | every screen after sign-in |
| Vous voyez l'état de 09:12. Vous pouvez lire, mais pas répondre. La page se reconnecte seule. | You see the state of 09:12. You can read, but not answer. The page reconnects by itself. | every screen after sign-in |
| Factory arrêtée | Factory stopped | every screen after sign-in |
| La factory est arrêtée | The factory is stopped | every screen after sign-in |
| Rien n'avance et vos réponses ne partent pas. Pour la relancer, ouvrez l'icône Factory sur votre ordinateur. | Nothing moves forward and your answers are not sent. To start it again, open the Factory icon on your computer. | every screen after sign-in |
| Menu | Menu | every screen after sign-in |
| Demandes ouvertes | Open requests | every screen after sign-in |
| Répondre autre chose | Answer something else | Board, Request, To handle, Plan, Conversation |
| Votre réponse | Your answer | Board, Request, To handle, Plan, Conversation |
| Envoyer ma réponse | Send my answer | Board, Request, To handle, Plan, Conversation |
| Recommandé. | Recommended. | Board, Request, To handle, Plan, Conversation |
| Décidé sans vous | Decided without you | Board, Request, To handle, Summary, Plan |
| À préciser | To settle | Board, Request, To handle, Conversation |
| j | d | Board, Request, Summary, Plan |
| Depuis le {a} · {d} | Since {a} · {d} | Board, Request, Summary, Plan |
| Du {a} au {b} · {d} | {a} to {b} · {d} | Board, Request, Summary, Plan |
| Bloque la demande | Stops the request | Board, Request, To handle, Plan |
| Conception | Design | Board, Request, Autonomy |
| La factory décrit ce que vous voulez, puis vous validez. | The factory describes what you want, then you approve it. | Board, Request, Autonomy |
| Découpage | Splitting | Board, Request, Autonomy |
| La demande est coupée en petites parties, livrables une par une. | The request is cut into small parts, delivered one by one. | Board, Request, Autonomy |
| Plan technique | Technical plan | Board, Request, Autonomy |
| La factory choisit comment construire et ce qu'elle peut réutiliser. | The factory chooses how to build and what it can reuse. | Board, Request, Autonomy |
| Description détaillée | Detailed description | Board, Request, Autonomy |
| Chaque partie reçoit une description précise et ses vérifications. | Each part gets a precise description and its checks. | Board, Request, Autonomy |
| Construction | Building | Board, Request, Autonomy |
| Les parties sont écrites et testées. | The parts are written and tested. | Board, Request, Autonomy |
| Vérification finale | Final check | Board, Request, Autonomy |
| Un second agent essaie de prendre le travail en défaut. | A second agent tries to find a fault in the work. | Board, Request, Autonomy |
| Contrôles et intégration | Checks and merge | Board, Request, Autonomy |
| Les contrôles automatiques passent, puis le travail rejoint le projet. | The automatic checks pass, then the work joins the project. | Board, Request, Autonomy |
| Mise en ligne | Going online | Board, Request, Autonomy |
| La nouveauté devient visible pour vos clients. | The change becomes visible to your customers. | Board, Request, Autonomy |
| Panneau d'informations | Information panel | Board, Request, Plan |
| Contesté | Contested | Request, To handle, Summary |
| Contester | Object | Request, To handle, Summary |
| Annuler | Cancel | To handle, Approve a plan, Account |
| Lire le résumé | Read the summary | Board, To handle |
| Fermer | Close | Board, Reader |
| Page | Page | Board, Search (phone tab) |
| Document | Document | Board, Search (phone tab) |
| Chercher une demande, une page, un document | Search a request, a page, a document | Board, Search (phone tab) |
| Résultats | Results | Board, Search (phone tab) |
| En ce moment | Right now | Board, Plan |
| Voir les autres points à traiter ({n}) | See the other points to handle ({n}) | Board, Plan |
| Prévu | Planned | Request, Summary |
| Réel | Actual | Request, Summary |
| Total | Total | Request, Summary |
| Répondu | Answered | Request, To handle |
| Votre réponse : {a} | Your answer: {a} | Request, To handle |
| Envoyée, le travail reprend. Vous pouvez la changer tant que la factory ne l'a pas utilisée. | Sent, the work starts again. You can change it as long as the factory has not used it. | Request, To handle |
| Changer ma réponse | Change my answer | Request, To handle |
| La factory l'a utilisée : elle ne peut plus changer. Pour obtenir autre chose, faites une nouvelle demande. | The factory has used it: it can no longer change. To get something else, make a new request. | Request, To handle |
| Coût | Cost | Request, Summary |
| Lire et décider | Read and decide | Request, To handle |
| Envoyer | Send | Approve a plan, Conversation |
| Aller au tableau | Go to the board | Summary, Page not found |
