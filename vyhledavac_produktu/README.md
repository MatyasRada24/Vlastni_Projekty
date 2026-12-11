# Lovec nabídek

Lokální aplikace v češtině pro hledání produktů na Bazoši, Aukru a eBay. Vybereš kategorii (stolní PC, mini PC, notebooky, telefony, komponenty), případně model, například **Legion 5** nebo **RTX 4080**, nastavíš filtry a agent projde zvolený počet stránek. Zobrazuje skutečně načtené nabídky, odkazy, důvody textové shody a stav každého zdroje. Žádná demonstrační data se nevydávají za živé výsledky.

## Spuštění ve Windows

Vyžaduje Node.js 22.9+ (ověřeno na Node.js 24).

```powershell
npm.cmd install
Copy-Item .env.example .env
npm.cmd start
```

Otevři **http://127.0.0.1:3210**. Bez klíčů fungují Bazoš a Aukro. Server je přístupný pouze na tomto počítači. Pro rychlé spuštění po instalaci lze použít `spustit.cmd`.

### Kategorie, model a filtry

Hledání je vždy kategorie a nepovinný model. Bez modelu se projde celá kategorie; s modelem musí inzerát obsahovat každou jeho část („RTX 4080“ odpovídá i „RTX4080 SUPER“, ne „RTX 4070 Ti, vyměním za 4080“). Model se zároveň hledá textem na Aukru a eBay; Bazoš vyhledávání zakazuje, takže prochází kategorii (u telefonů sekci značky). Stav (na opravu / jakýkoliv), cena a parametry kategorie se nastavují jen ve filtrech, nic se nevyvozuje z volného textu.

Formulář má tři části:

1. **Co hledáš**: druh zboží (stolní PC, mini PC, notebook, telefon, komponenty), minimální a maximální cena, stav a nepovinný model.
2. **Parametry** podle druhu zboží:
   - **Stolní PC, mini PC, notebook**: výrobce a řada procesoru (Core i3–i9, Core Ultra 5–9, Ryzen 3–9, Ryzen AI 5–9, Ryzen AI Max, Apple M1–M6, Snapdragon X…) a grafiky (RTX 20–50, GTX 10/16, RX 400–9000, Arc A/B, integrovaná Iris, UHD, Radeon…), třída grafiky (xx50–xx90, např. RTX 4070 i RX 6700 XT jsou xx70), řada grafiky přesně nebo „a novější“ (RTX 30 a novější), konkrétní model procesoru a grafiky (např. i5-10400 projde i jako i5-10400F; RX 6800 nepustí RX 6800 XT), RAM alespoň 8–128 GB, typ RAM (DDR2–DDR5), disk alespoň 256 GB–4 TB, typ disku (HDD, SATA SSD, M.2 SSD).
   - **Telefony**: značka, OS (Android / iOS), rodina procesoru (Apple A, Tensor, Snapdragon, Exynos, Dimensity…; u zvolené značky nejdřív její čipy), RAM a úložiště.
   - **Komponenty**: druh (procesor, grafická karta, RAM, SSD, PC skříň, zdroj, chlazení, základní deska) a značka, u procesoru a grafiky i řada a konkrétní model. Dále SSD rozhraní, PCIe, kapacita, rychlost čtení, výdrž v TBW a zdraví disku; GPU VRAM a PCIe; CPU patice a počet jader; RAM typ, provedení (DIMM / SO-DIMM), kapacita a frekvence; zdroj výkon, certifikace 80 PLUS a modularita; deska patice, typ paměti, formát, počet slotů M.2 a PCIe; chlazení vzduchové nebo vodní (AIO).
3. **Další filtry**: povinné a vyloučené výrazy, lokalita, kraj, počet stránek a popisů, aukce, neznámá cena, ocenění notebooků a uložená hledání.

Hodnoty se čtou z názvu, jinak z popisu; patice procesoru se odvodí i z generace (i5-12400 → LGA1700) a desky z čipsetu (B550, B450M → AM4). Rozsahy z parametrů Aukra („550 - 649 W“) se nepočítají jako hodnota. Inzerát bez dané hodnoty projde jen se zapnutým „Pustit i inzeráty, které vybraný parametr neuvádějí“. Mini PC se hledá v sekcích stolních počítačů a inzerát musí mini PC jmenovat (Mini PC, NUC, Tiny, USFF…); PC skříně sdílejí sekci Bazoše se zdroji, proto musí inzerát jmenovat skříň.

### eBay

Používá [oficiální Browse API](https://developer.ebay.com/api-docs/buy/static/api-browse.html), marketplace `EBAY_US`, kategorii a anglický dotaz. Pro poškozené zboží používá `conditionIds:{7000}`. Aukce zobrazuje jako aktuální příhoz; u nabídky s možností Buy It Now používá pevnou cenu.

Potřebuje produkční `EBAY_CLIENT_ID` a `EBAY_CLIENT_SECRET` s přístupem k Browse API. Server získá application token přes [OAuth client credentials](https://developer.ebay.com/develop/guides/sell/authorization) a drží jej v paměti do expirace. Alternativou je dočasný `EBAY_ACCESS_TOKEN`. Pouhé vyplnění klíčů nepotvrzuje oprávnění účtu: přístup se ověří při hledání. Bez klíčů je zdroj označen „nenakonfigurován“, nikoli jako zdroj bez nabídek. Scraping webového eBay se nepoužívá.

## Jak probíhá hledání

1. **Plán**: zvolená kategorie, model a filtry. V plánu je vidět každá skupina výrazů (OR uvnitř skupiny, AND mezi skupinami).
2. **Sběr**: 1–100 stránek na web, výchozí rozsah 20. Bazoš má obvykle 20 položek na stránku; eBay se dotazuje po 50. Počet položek Aukra se řídí stránkou webu. Zdrojové nabídky se deduplikují podle ID. Při přesně opakované sadě ID se daný průchod zastaví; pouhý překryv s dřívějšími stránkami další procházení nezastavuje. Vyšší limity prodlužují běh, nikoli rychlost požadavků.
3. **Popisy**: nastavitelných 0–500 detailů z každého českého webu (výchozí hodnota 60). Agent dává přednost nabídkám, u kterých ve výpisu chybí závada nebo požadovaná vlastnost; finální filtry uplatní po načtení detailu. Nabídky mimo cenu či lokalitu ani zjevné příslušenství zbytečně nedočítá. Neprohlédnuté a chybějící popisy jsou označené. eBay v této verzi používá jen souhrn dostupný přes API.
4. **Filtry**: cena zboží bez dopravy, poškození nebo netestovaný stav, povinné/vyloučené výrazy, text lokality, aukce. Text se porovnává bez diakritiky; zápisy RTX3060, RTX-3060 a RTX 3060 jsou ekvivalentní. Slovník zahrnuje další řady notebooků. Krátké názvy jako ROG se hledají po slovech, aby neodpovídaly třeba slovu program. Lokalita je podřetězec, nikoli okruh v km. Neznámá cena je standardně vyloučena; lze ji výslovně povolit i při nastaveném rozpočtu. Neznámý typ prodeje se při zákazu aukcí vyloučí.
5. **Výsledky**: přibývají už při načítání stránek a popisů. Při zastavení zůstávají získané výsledky. Rozhraní vykresluje nabídky po 100 s tlačítkem pro další; CSV zahrnuje celý aktuálně filtrovaný výsledek. Skóre vyjadřuje pouze textovou shodu, ne výhodnost nákupu. Doprava, příhoz, ruční kurz a neověřený stav mají vlastní upozornění. Oblíbené nabídky, uložené filtry a CSV jsou dostupné v rozhraní.

### Zdroje a omezení pokrytí

- **Bazoš**: prochází veřejné kategorie, nikoli adresy hledání zakázané v [robots.txt](https://pc.bazos.cz/robots.txt). Kategorie notebooky, stolní PC a mini PC, komponenty (RAM, CPU, GPU, SSD, PC skříně, zdroje, chlazení, základní desky) a telefony jsou mapované přímo; telefony podle zvolené nebo zadané značky. Nabídky filtruje lokálně. TOPované inzeráty ovlivňují pokrytí prvních stránek; aplikace neslibuje kompletní ani chronologický přehled trhu.
- **Aukro**: prochází kategorii zvoleného zboží; model nebo značku v ní hledá textem. Čte data hlavního výpisu vložená v HTML, nikoli doporučovací karusely. Při změně struktury má zálohu v JSON-LD, kde typ prodeje zůstává „neověřen“. [robots.txt](https://aukro.cz/robots.txt) se ověřuje za běhu.
- **eBay**: výše uvedené produkční API, omezené získaným oprávněním. Při rozsahu alespoň 4 stránek střídá cílené hledání s širším průchodem kategorie (každá čtvrtá stránka, případně po vyčerpání cíleného dotazu). Oba průchody sdílejí celkový limit, mají vlastní stránkování a společnou deduplikaci. Širší průchod nevyžaduje klíčová slova ani štítek poškození; rozhodují místní filtry. EXTENDED vrací dostupný krátký popis a město. Dostupnost dopravy do ČR, clo a konečná cena vyžadují ověření na eBay. Zvolená lokalita se porovnává pouze s vráceným textem lokality.
- Automatický přístup k HTML má odstup alespoň 1,2 s mezi požadavky na stejný web, mezipaměť 5 minut a kontrolu robots.txt. Na HTTP 403/429 nebo CAPTCHA se zastaví; ochrany neobchází.
- Neúspěšný zdroj, změna parseru a skutečně prázdný výsledek jsou odlišné stavy. Při částečné chybě se zachovají již načtené nabídky.
- Pravidla poškození jsou heuristická a mohou mít falešné shody nebo něco přehlédnout. Výraz „netestovaný“ je kandidát k prověření. Popis závady není diagnóza. Fotografie se neanalyzují AI.
- Kurzy v nastavení jsou **ruční orientační hodnoty**, nikoli živý kurzovní lístek. Cenový filtr nepřičítá dopravu, clo, daně ani poplatky. Přepočet měn jiných než CZK/USD/EUR/GBP není podporován.
- Vyhledávání se spouští ručně. Žádné automatické nákupy, kontaktování prodejců ani plánované prohledávání na pozadí.

## Parametry notebooku a hrubý rozdíl

Z názvu a dostupného popisu se lokálně rozpoznávají značka, řada/model, vybraná výrobní označení, CPU, GPU, RAM a disk. Přednost mají pojmenovaná pole („Procesor:“, „RAM:“, parametry Aukra), potom název inzerátu a nakonec volný text popisu; rozpor uvnitř rozhodujícího zdroje nechá údaj neznámý. Nabídky rozšíření („lze rozšířit na 32 GB“), paměť grafické karty a přání při výměně se ignorují. U Aukra se čte celý popis i tabulka parametrů z detailu; intervalové parametry („16 – 31 GB“) se za přesnou hodnotu nepovažují. Rozpoznávání je konzervativní a nepokrývá všechna označení. Neznámé či rozporné údaje zůstávají prázdné; VRAM se nepovažuje za RAM. Více různých disků se nesčítá bez jistoty konfigurace. Kapacita 1 TB se pro filtr převádí na 1000 GB. Model, CPU a GPU lze filtrovat textem, RAM a disk minimální kapacitou. Chybějící vybraný parametr nabídku vyloučí, pokud výslovně nezapneš zahrnutí neznámých parametrů. Známá neshoda neprojde ani pak. Nedostatečné výpisy se mohou doplnit z detailů v nastaveném limitu.

Po sběru nabídek se pro kategorii notebooků automaticky ověřují nové kusy na **Mironetu**. Vyhledává se výrobní označení, případně značka a model; z jednoho hledání se prověří nejvýše 8 produktových stránek. Vyhledání ceny lze vypnout a limit odlišných konfigurací nastavit od 1 do 200 (výchozí 30). Stejné konfigurace sdílejí dotaz v rámci běhu. Používají se stejné limity rychlosti, robots.txt, kontrola přesměrování a pětiminutová mezipaměť jako u ostatních HTML zdrojů. Vyhledávaný model se odesílá Mironetu; neodesílají se kontakty prodávajících.

U **telefonů, grafických karet a procesorů** se cena nového kusu hledá na **K24**. Když K24 model neprodává (třeba Pixel 11 Pro a Pro XL), zkusí se **Mironet**. Ostatní komponenty (RAM, SSD, zdroj, deska, skříň, chlazení) se hledají podle značky a modelu z názvu („Corsair RM750x 750W“ → „Corsair RM750x“) a musí sedět kapacita, typ paměti nebo výkon. **Stolní PC a mini PC** se oceňují součtem nového procesoru a samostatné grafiky; RAM, disk, skříň a zdroj v součtu nejsou, proto je cena vždy orientační. Model telefonu se vezme z názvu inzerátu („Google Pixel 10 Pro XL – FOR PARTS“ → „Pixel 10 Pro XL“), u dílů model čipu. Počítá se jen stejný model: „Pixel 10 Pro“ není „Pixel 10 Pro XL“, „S25+“ není „S25“ a pouzdra, skla ani hotová PC se nepočítají. Přednost má kus se stejným úložištěm. Cena se ukáže v kartě místo „— Kč“. Heureka, Alza, Datart a Zboží.cz automatický přístup blokují nebo ho zakazují v robots.txt, proto jsou jen odkazy pro ruční hledání.

Cena se přijme pouze u produktu označeného jako nový a dostupný, s cenou CZK z jeho vlastních strukturovaných dat. Vyžaduje se stejné výrobní označení bez známých rozporů, nebo shodná značka, model, CPU, GPU, RAM, kapacita a typ disku. Druhá varianta má slabší jistotu: displej, OS, klávesnice a ostatní výbava mohou být odlišné. Pokud u inzerátu chybí RAM nebo disk, použije se jako třetí, „orientační“ úroveň shoda modelu, CPU a GPU bez známého rozporu; karta ji tak označí a ukáže rozpětí nalezených cen. Odkazy z vyhledávání obchodu se řadí podle shody názvu s modelem, CPU a GPU. Ověřovací stránka proti robotům (např. ALTCHA) se hlásí jako odmítnutý přístup, ne jako nenalezená cena. Na kartě je zdrojový odkaz, typ shody a čas ověření. Jde o dostupnou cenu u jednoho prodejce, nikoli kompletní průzkum ani původní zaváděcí cenu. Starší model nemusí být jako nový v prodeji; v takovém případě se zisk nehádá. Chyba zdroje a dosažení limitu jsou viditelně odlišeny od nedohledané shody.

- **Hrubý rozdíl = cena nového − nákupní cena rozbitého kusu.**
- **Maximální nákup = cena nového − požadovaný hrubý rozdíl.**
- **Čistý odhad = cena nového − nákup − díly a oprava − doprava − poplatky.**

Například nový kus za 20 000 Kč a rozbitý za 4 000 Kč dávají hrubý rozdíl 16 000 Kč. Při požadovaném rozdílu 3 000 Kč je maximální nákup 17 000 Kč. Výpočet zachovává záporné výsledky a neznámou nákupní cenu. Nejde o garantovanou prodejní cenu: použitý kus se obvykle prodá levněji než nový.

**Náhradní díly u telefonů.** Když inzerát telefonu uvádí rozbitý displej, vadnou baterii, nefunkční nabíjení nebo poškozená záda, program otevře stránku stejného modelu na **Mobilních dílech** (mobilnidily.cz) a cenu dílu započítá do nákladů místo pevného odhadu. Model se hledá podle odkazů z úvodní stránky obchodu (jeho vyhledávání je pro roboty zakázané): „Galaxy S25“ není „S25 Ultra“. Ochranná skla, samotné sklo displeje, lepení a flex kabely se nepočítají. Přednost má originální díl (např. „Originální … (Service Pack)“), pak repasovaný originál, OEM a nakonec kopie (INCELL, Bulk); mezi stejně kvalitními díl skladem a pak nejlevnější. Kvalita je v kartě u každé položky. Každá karta telefonu ukazuje „Ceny oprav“: displej, baterii, nabíjecí konektor a zadní kryt s odkazem na díl, i když inzerát závadu neuvádí. Tučně jsou opravy podle závady z inzerátu, jen ty se odečítají ve výpočtu. Ostatní závady (nezapne se, polití, deska) zůstávají jako pevný odhad označený „(odhad)“. Servisní díly odpovídají automatickým požadavkům ochranou Cloudflare, proto se nepoužívají.

**Náhradní díly u notebooků.** Model se vezme z názvu inzerátu („Lenovo ThinkPad T480“, „HP ProBook 450 G5“, „IdeaPad 700-15ISK“). Klávesnice, napájecí konektor a panty se hledají na **Notebook dílech** (notebookdily.cz) podle mapy stránek, protože vyhledávání a seznamy kategorií jsou pro roboty zavřené; web žádá 5 s mezi požadavky a program to dodržuje. Baterie se hledají na **BatteryShopu** (batteryshop.cz); prodává jen kompatibilní baterie, v kartě jsou tak označené. U **MacBooků** se díly berou z Mobilních dílů podle označení modelu (Air M1 = A2337; když inzerát označení neuvádí, odvodí se z čipu a úhlopříčky). Displeje ostatních notebooků se podle modelu neprodávají (panel se vybírá podle velikosti a konektoru), zůstávají proto jako odhad.

## Čistý odhad, závady a hlídání

- **Závady a rizika** (`src/defects.js`): z textu inzerátu se určí typ závady (nezapne se, displej, BIOS, polití, deska, grafika, nabíjení, klávesnice, panty, baterie, netestováno) a rizika. Rizika „zámek BIOSu“, „iCloud“ a „blokace“ znamenají, že kus může být jen na díly; „chybí díly“, „bez nabíječky“ a „po pokusu o opravu“ jsou varování. Věty jako „bez hesla v BIOSu“ nebo „odhlášený z iCloudu“ se berou jako vyloučení rizika. Výsledky jde filtrovat podle typu závady a zamčené kusy skrýt.
- **Čistý odhad** = odhad prodeje − nákup − doprava (u inzerátu bez údaje odhad) − oprava podle typu závady − poplatky − dovozní náklady. Více závad se sčítá. Částky jsou odhad, ne diagnóza, a upravíš je v dialogu „Připojení a náklady“ (ukládají se v prohlížeči).
- **eBay mimo EU**: notebooky mají v EU nulové clo, přičítá se ale DPH 21 % z ceny a dopravy a poplatek dopravce za proclení. Měny se přepočítávají denním kurzem ČNB (`/api/rates`, mezipaměť 6 h); v nastavení lze přepnout na vlastní kurzy.
- **Bazarová prodejní cena**: z inzerátů prohlédnutých v témže hledání (funkční, pevná cena v Kč) se počítá medián stejného modelu, CPU a GPU, potom stejného CPU a GPU, u Apple modelu a čipu. Odhad prodeje je 90 % mediánu. Úroveň „jen stejná dedikovaná grafika“ je hrubá a použije se jen tam, kde chybí cena nového.
- **Paměť mezi běhy** (`data/store.json`, mimo git): kdy byl inzerát poprvé viděn a historie jeho ceny. Karty ukazují „Nové“, „Zlevněno o…“, filtr „Jen nové a zlevněné“. Nabídky lze skrýt; skryté se ukládají tamtéž.
- **MacBooky**: čip Apple (M1–M5) slouží zároveň jako grafika. Cena nového se bere z oficiálního českého Apple Store (nejlevnější konfigurace stejné velikosti a čipu, označeno jako orientační). Apple prodává jen aktuální generaci; starší čipy nový nekoupíš a hodnotí se bazarovou cenou podle modelu a čipu. K24 MacBooky neprodává, nabízí jen příslušenství, které se jako cena notebooku nepřijímá.
- **Vlastní cena nového** může platit pro všechny nabídky se stejným modelem, CPU a GPU.
- **Kraj**: filtr podle kraje určeného z PSČ (podle poštovních okrsků, přibližně) nebo názvu krajského města.
- **Stejný kus na více webech**: inzeráty z různých webů se stejným názvem (alespoň 3 shodná slova a 70 % slov), cenou v rozmezí 30 % a bez rozporu v rozpoznaných parametrech se sloučí do jedné karty s nejlevnější nabídkou; ostatní weby jsou pod názvem jako „Stejný kus i na“.
- **Hlídání**: uložené hledání se spouští v intervalu 30 min až 24 h, jen když běží server a souběžně neběží ruční hledání. Upozorní na nové nebo zlevněné kusy nad zvolený hrubý rozdíl. Hlídá se celé vyplněné hledání včetně řady, třídy a modelu; dialog ukazuje jeho shrnutí a každé upozornění říká proč, např. „Nové RADEON RX 6700XT pod 5 000 Kč“. Upozornění prohlížeče se zobrazí, dokud je stránka otevřená.
- **Obchodníci**: sledovaní prodejci z Aukra a eBay (až 30). Prodejce přidáš odkazem (`aukro.cz/uzivatel/jmeno`, `ebay.com/usr/jmeno`), jménem nebo tlačítkem „Sledovat prodejce“ u nabídky. Aplikace načte až 300 jeho nabídek a znovu je zkontroluje, když jsou starší než 30 minut (při otevření záložky nebo jednou za hodinu, pokud běží server). Nové a zlevněné nabídky od posledního otevření záložky jsou označené. Bazoš inzeráty jednoho prodejce procházet nedovoluje (`hodnoceni.php`, `idphone=` v robots.txt).

## Uložení a soukromí

Posledních 20 běhů je v paměti procesu; restart je odstraní. Historie nabídek, skryté nabídky, nastavení hlídání a sledovaní prodejci s jejich posledními nabídkami jsou v `data/store.json`; smazáním souboru se vynulují. Oblíbené nabídky, poslední filtry a až 20 uložených hledání jsou v `localStorage` aktuálního prohlížeče. Nejde o trvale synchronizovanou databázi. Uložená nabídka může později zmizet nebo změnit cenu. Klíče jsou jen v `.env`, který je v `.gitignore`. Fotografie se načítají přímo z původních zdrojů.

## Ověření

```powershell
npm.cmd test
npm.cmd run test:live
```

Jednotkové a integrační testy ověřují parsování, měny, aukce, filtry, plán z kategorie a modelu, deduplikaci, chyby zdrojů, zrušení a bezpečnost lokálního HTTP serveru. `test:live` provede jeden skutečný výpis Bazoše a Aukra; nepoužívá klíče ani placená API. Živé eBay volání je možné ověřit až s vlastními klíči.

### Soubory

- `server.js`: lokální HTTP API, běhy, zastavení a statická aplikace.
- `src/planner.js`: plán hledání z kategorie, modelu a filtrů.
- `src/sources.js`, `src/http.js`, `src/parsers.js`: adaptéry, řízené stahování a parsování.
- `src/matching.js`: filtry, důvody shody, upozornění.
- `src/sellers.js`: sledovaní prodejci a načítání jejich nabídek.
- `src/parts.js`: parametry komponent (SSD, GPU, CPU, RAM, zdroj, deska) a jejich filtry.
- `public/`: samostatné webové rozhraní bez sestavovacího kroku.

Pokud web změní HTML nebo pravidla přístupu, upravuje se jeho adaptér a testy. Aplikace při nerozpoznané struktuře nevydává chybu parseru za nulový počet nabídek.
