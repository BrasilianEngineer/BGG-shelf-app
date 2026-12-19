// Mock BoardGameGeek XML API2 responses, in the format the real API returns.
// The game data is loosely based on real games but invented for testing.
const games = [
  { id: 68448, name: '7 Wonders', sort: 1, year: 2010, min: 2, max: 7, w: 2.3112, rank: 118, avg: 7.70, bayes: 7.544, cats: ['Ancient','Card Game','City Building','Civilization','Economic'], mechs: ['Closed Drafting','Hand Management','Set Collection','Simultaneous Action Selection','Variable Player Powers'],
    poll: { 1:[0,0,50], 2:[10,100,900], 3:[200,700,100], 4:[800,400,20], 5:[700,400,30], 6:[300,600,100], 7:[250,500,200] } },
  { id: 173346, name: '7 Wonders Duel', sort: 1, year: 2015, min: 2, max: 2, w: 2.2263, rank: 22, avg: 8.1, bayes: 7.946, cats: ['Ancient','Card Game','City Building','Civilization'], mechs: ['Open Drafting','Set Collection','Tug of War'],
    poll: { 1:[0,0,100], 2:[2000,100,5] } },
  { id: 224517, name: 'Brass: Birmingham', sort: 1, year: 2018, min: 2, max: 4, w: 3.87, rank: 1, avg: 8.6, bayes: 8.4, cats: ['Economic','Industry / Manufacturing','Transportation'], mechs: ['Hand Management','Income','Loans','Network and Route Building'],
    poll: { 1:[0,0,100], 2:[200,600,100], 3:[700,300,20], 4:[900,200,10] } },
  { id: 31260, name: 'Agricola', sort: 1, year: 2007, min: 1, max: 4, w: 3.64, rank: 50, avg: 7.9, bayes: 7.718, cats: ['Animals','Economic','Farming'], mechs: ['Worker Placement','Hand Management'],
    poll: { 1:[100,300,200], 2:[200,500,100], 3:[500,400,50], 4:[600,300,40] } },
  { id: 12, name: 'The Castles of Burgundy', sort: 5, year: 2011, min: 1, max: 4, w: 3.0, rank: 30, avg: 8.0, bayes: 7.9, cats: ['Dice','Medieval','Territory Building'], mechs: ['Dice Rolling','Tile Placement'],
    poll: { 1:[10,50,300], 2:[900,200,10], 3:[100,500,200], 4:[100,400,300] } },
  { id: 99, name: 'Unrated Thing', sort: 1, year: 2024, min: 3, max: 5, w: 0, rank: null, avg: 0, bayes: 0, cats: [], mechs: [], poll: {} },
];
// Expansions: two for 7 Wonders, one whose base game isn't in the collection.
const expansions = [
  { id: 110308, name: '7 Wonders: Leaders', sort: 1, year: 2011, min: 2, max: 8, w: 2.39, rank: null, avg: 7.6, bayes: 6.9, cats: ['Ancient'], mechs: ['Closed Drafting'], poll: {}, base: 68448 },
  { id: 111661, name: '7 Wonders: Cities', sort: 1, year: 2012, min: 2, max: 8, w: 2.47, rank: null, avg: 7.6, bayes: 6.8, cats: ['Ancient'], mechs: ['Closed Drafting'], poll: {}, base: 68448 },
  { id: 360699, name: 'QE: Commodities', sort: 1, year: 2022, min: 3, max: 5, w: 2.33, rank: null, avg: 7.9, bayes: 6.0, cats: [], mechs: [], poll: {}, base: 266830 },
];
const all = [...games, ...expansions];
const xmlEsc = (s) => s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/"/g,'&quot;');
const img = (id) => `https://cf.geekdo-images.com/test${id}__original/img/x=/pic${id}.jpg`;
exports.games = games;
exports.expansions = expansions;
exports.imageUrl = img;
// subtype "boardgameexpansion" answers the expansions; otherwise the base games.
exports.collectionXml = (subtype) => { const list = subtype === 'boardgameexpansion' ? expansions : games; return `<?xml version="1.0" encoding="utf-8" standalone="yes"?>
<items totalitems="${list.length}" termsofuse="https://boardgamegeek.com/xmlapi/termsofuse" pubdate="Mon, 14 Dec 2026 20:00:00 +0000">
${list.map((g) => `<item objecttype="thing" objectid="${g.id}" subtype="${g.base ? 'boardgameexpansion' : 'boardgame'}" collid="${g.id}0">
  <name sortindex="${g.sort}">${xmlEsc(g.name)}</name>
  <yearpublished>${g.year}</yearpublished>
  <image>${img(g.id)}</image>
  <thumbnail>${img(g.id).replace('__original','__thumb')}</thumbnail>
  <stats minplayers="${g.min}" maxplayers="${g.max}"><rating value="${g.id === 68448 ? 8 : 'N/A'}"><usersrated value="1"/></rating></stats>
  <status own="1" prevowned="0" fortrade="0" want="0" wanttoplay="0" wanttobuy="0" wishlist="0" preordered="0" lastmodified="2024-01-01 00:00:00"/>
  <numplays>${g.id % 7}</numplays>
</item>`).join('\n')}
${list === games ? `<item objecttype="thing" objectid="68448" subtype="boardgame" collid="2"><name sortindex="1">7 Wonders</name><status own="1"/><numplays>0</numplays></item>` : ''}
</items>`; };
exports.thingXml = (ids) => `<?xml version="1.0" encoding="utf-8"?>
<items termsofuse="https://boardgamegeek.com/xmlapi/termsofuse">
${all.filter((g) => ids.includes(g.id)).map((g) => `<item type="${g.base ? 'boardgameexpansion' : 'boardgame'}" id="${g.id}">
  <thumbnail>${img(g.id)}</thumbnail><image>${img(g.id)}</image>
  <name type="primary" sortindex="${g.sort}" value="${xmlEsc(g.name)}"/>
  <name type="alternate" sortindex="1" value="Alt name"/>
  <description>You are the leader of one of the 7 great cities of the Ancient World.&amp;#10;&amp;#10;Gather resources &amp;amp; develop commercial routes. &amp;quot;Quoted&amp;quot; &lt;b&gt;not bold&lt;/b&gt;</description>
  <yearpublished value="${g.year}"/><minplayers value="${g.min}"/><maxplayers value="${g.max}"/>
  <poll-summary name="suggested_numplayers" title="User Suggested Number of Players"><result name="bestwith" value="Best with 4–5 players"/></poll-summary>
  <poll name="suggested_numplayers" title="User Suggested Number of Players" totalvotes="1000">
    ${Object.entries(g.poll).map(([n, [b, r, x]]) => `<results numplayers="${n}"><result value="Best" numvotes="${b}"/><result value="Recommended" numvotes="${r}"/><result value="Not Recommended" numvotes="${x}"/></results>`).join('')}
    ${Object.keys(g.poll).length ? `<results numplayers="${g.max}+"><result value="Best" numvotes="0"/><result value="Recommended" numvotes="5"/><result value="Not Recommended" numvotes="500"/></results>` : ''}
  </poll>
  <playingtime value="30"/><minplaytime value="30"/><maxplaytime value="${g.id === 31260 ? 150 : 30}"/><minage value="10"/>
  ${g.cats.map((c, i) => `<link type="boardgamecategory" id="${1000 + i}" value="${xmlEsc(c)}"/>`).join('')}
  ${g.mechs.map((c, i) => `<link type="boardgamemechanic" id="${2000 + i}" value="${xmlEsc(c)}"/>`).join('')}
  ${g.base ? `<link type="boardgameexpansion" id="${g.base}" value="Base game" inbound="true"/>` : '<link type="boardgameexpansion" id="110308" value="7 Wonders: Leaders"/>'}
  <link type="boardgamedesigner" id="9714" value="Antoine Bauza"/>
  <link type="boardgamepublisher" id="4384" value="Repos Production"/>
  <statistics page="1"><ratings>
    <usersrated value="1000"/><average value="${g.avg}"/><bayesaverage value="${g.bayes}"/>
    <ranks>
      <rank type="subtype" id="1" name="boardgame" friendlyname="Board Game Rank" value="${g.rank ?? 'Not Ranked'}" bayesaverage="${g.bayes}"/>
      ${g.rank ? `<rank type="family" id="5497" name="strategygames" friendlyname="Strategy Game Rank" value="${g.rank + 3}" bayesaverage="7.5"/>` : ''}
    </ranks>
    <averageweight value="${g.w}"/>
  </ratings></statistics>
</item>`).join('\n')}
</items>`;
