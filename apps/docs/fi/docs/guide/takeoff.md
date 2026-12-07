# Tietojen talteenotto

::: warning Ilmainen, sellaisenaan, omalla vastuulla
Open Model Viewer on ilmainen ja tarjotaan sellaisenaan ilman mitään takuuta (MPL-2.0). Tietojen talteenotossa on vielä
hiottavaa: tarkista luvut mallista ennen kuin luotat niihin.
:::

3D-näkymän alla oleva data-alue muuttaa mallin taulukoiksi määrälaskentaohjelmien tapaan.

## Taulukot

- **Tilat**: jokainen tila kerroksineen, nimineen, lattia- ja seinäaloineen. Jos mallissa ei ole seinäalaa, se lasketaan
  piiri × korkeus (merkitään taulukkoon).
- **Osat**: rakennusosat luokan, kerroksen, tyypin, järjestelmän, määrän, pituuden, pinta-alan ja tilavuuden kanssa.
  Samanlaiset osat (sama tyyppi ja mitat) voi yhdistää yhdeksi riviksi määrineen ja summineen.

Sarakkeet, joilla ei ole mallissa arvoja, jätetään pois: talotekniikkamallissa ei ole aloja eikä arkkitehtimallissa järjestelmiä.

## Osat, jotka ovat malleissa useaan kertaan

Kahdessa mallissa on usein sama osa: sama seinä arkkitehdin ja rakennesuunnittelijan mallissa. Osa, jolla on sama GUID,
sama luokka ja sama paikka (millimetrin tarkkuudella), on **yksi rivi ja lasketaan kerran**; rivillä on ensin avatun
mallin luvut. Osat, joilla on sama GUID eri paikoissa, lasketaan kaikki, ja samoin ne, joiden paikkaa ei tiedetä:
mieluummin osa liikaa ja siitä huomio kuin osa liian vähän.

Kun laskennasta on kerrottavaa, data-alueen yläreunassa on varoitusnappi, jossa on luku. Siitä avautuu luettelo: montako
osaa laskettiin kerran (ja eroavatko niiden luvut mallien välillä), montako osaa laskettiin, vaikka niillä on sama GUID,
ja monellako kokonaisuudella on luku summassa osiensa lisäksi. **Näytä** valitsee kyseiset osat. Kun avaat tai suljet
mallin, kaikki lasketaan uudestaan.

## Kaikki, näkyvät tai valitut

Data-alueen yläreunan kytkin valitsee, mistä osista taulukot tehdään:

- **Kaikki** (aluksi): avointen mallien kaikki osat riippumatta siitä, mitä 3D-näkymässä näkyy.
- **Näkyvät**: 3D-näkymässä näkyvät osat, eli ei piilotettuja ja vain näytettävät kerrokset. Läpinäkyvä osa on näkyvä.
  Osa, jolla ei ole omaa muotoa, esimerkiksi syöksyistä koostuva porras, on taulukossa, kun jokin sen osista näkyy. Tilat ovat
  taulukossa, kun ne on laitettu näkyviin.
- **Valitut**: 3D-näkymässä tai rakennepuussa valitut osat. Taulukon rivin klikkaus valitsee rivin, mutta muut rivit
  pysyvät taulukossa; klikkaa **Valitut** uudelleen, kun haluat jättää vain sen, mikä on nyt valittuna.

Ryhmät, määrät, summat, suodattimet ja viennit koskevat silloin näitä osia. Taulukko päivittyy, kun piilotat, näytät ja
valitset osia. Leikkaus ei vaikuta siihen. Valintaa ei tallenneta: sovellus alkaa aina kaikista.

## Sarakkeet mallin ominaisuuksista

Lisää sarakkeeksi mikä tahansa valittujen osien ominaisuus tai määrä (Pset_WallCommon, Qto_…, materiaali,
luokitus …).

### Arvo vai summa

Lukuarvoinen sarake näytetään arvona tai summana:

- **Arvo**: jokainen rivi näyttää arvonsa, ja ryhmä tai yhteensä-rivi näyttää sen, jos kaikilla sen riveillä on sama
  arvo (muuten tyhjä). Sen mukaan voi ryhmitellä, ja samanlaiset osat, joilla on sama arvo, ovat yksi rivi
  kappalemäärineen Määrä-sarakkeessa (montako DN 20 -venttiiliä, montako putkea kutakin kokoa).
- **Summa**: jokainen rivi näyttää arvonsa, ja ryhmät, yhdistetyt rivit ja yhteensä-rivi näyttävät summan
  yksikköineen (putkilinjan kokonaispituus). Summattavan sarakkeen nimen perässä on **Σ** otsikossa ja
  sarakeluettelossa. Sen mukaan ei voi ryhmitellä: kun valitset Summan, sarake poistuu ryhmittelystä ja taulukko
  ryhmitellään ja summataan uudelleen saman tien (ryhmittelevä sarake on ensimmäisessä sarakkeessa, jonka valikossa on
  **Summaa, pois ryhmittelystä**). Kun palaat Arvoon, ryhmittelyä ei palauteta; ryhmittele itse.

Määräsetit (Qto_…, `IfcElementQuantity`) summataan ja muut näytetään arvoina, kunnes valitset toisin sarakkeen
otsikkovalikosta (**Arvo** / **Summa**). Valinta seuraa ominaisuussetin ja ominaisuuden nimeä, joten se pätee
jokaisessa mallissa, jossa sama ominaisuus on, ja se muistetaan laitteellasi. Yksikkö on se, jonka malli kertoo
SI-yksiköissä (m, m², m³, kg, m³/s, W, Pa …; [miten](./data-correctness.md#miten-luvut-lasketaan)); luku ilman yksikköä näytetään sellaisenaan.
Ominaisuus, jolla on avoimissa malleissa eri yksiköitä, on tekstisarake: sen lukuja ei lasketa yhteen. Tekstisarakkeet ovat arvoja kuten ennenkin.

Viennit seuraavat taulukkoa: summatun sarakkeen summat ovat CSV:ssä ja työkirjassa, arvosarakkeen arvot.

## Ryhmittely, lajittelu ja summat

Ryhmittele yhden tai useamman sarakkeen mukaan (esim. luokka → kerros → tyyppi). Jokaisella ryhmällä on määrä ja summat;
ryhmät voi avata ja sulkea. Rivien valinta valitsee osat 3D:ssä ja päinvastoin. Ctrl + klikkaus (Macissa Cmd)
lisää tai poistaa rivin ja Shift + klikkaus valitsee välin, myös ryhmäriveistä; kaksoisklikkaus kohdistaa näkymän rivin osiin
([valinta](./viewing#valinta-ja-ominaisuudet)).

Mallin tasot ovat osataulukon **Tasot**-sarakkeessa, joka on piilossa, kunnes näytät sen tai ryhmittelet sen mukaan.
Usealla tasolla oleva osa on yhdellä rivillä tasojensa yhteisessä ryhmässä (`A / B`), joten mitään ei lasketa kahteen
kertaan.

## Suodatus

Suodata taulukkoa minkä tahansa sarakkeen mukaan sen otsikkovalikosta (**Suodata…**, tai napsauta otsikkoa
hiiren oikealla):

- **Arvosarake** (teksti tai arvona pidetty luku): valitse listasta näytettävät arvot. Jokaisen arvon vieressä on sen
  rivimäärä, ja listaa voi hakea; **Valitse N osumaa** valitsee kaikki haun löytämät arvot (kaikki `DN50 …`). Lista
  laskee rivit, jotka muiden sarakkeiden suodattimet jättävät.
- **Summasarake**: anna väli (vähintään – enintään, päät mukaan lukien, kumman tahansa voi jättää tyhjäksi). Arvoa
  verrataan niin kuin taulukko sen näyttää, sarakkeen desimaaleihin pyöristettynä: 1,96 m näkyy 2,0:na ja kuuluu
  ehtoon "vähintään 2".
- **Kaikki sarakkeet**: **Kaikki**, **Ei tyhjä** tai **Tyhjä**, kukin rivimäärineen.

Usean sarakkeen suodattimet yhdistetään: rivi näkyy, kun se läpäisee jokaisen (esimerkiksi järjestelmätyyppi L01, DN50,
pituus vähintään 2 m). Suodatus tehdään osille ennen ryhmittelyä ja yhdistämistä, joten ryhmät, niiden summat,
Kpl-sarake, yhteensärivi ja taulukon alareunan näkyvien määrä ovat suodatettujen rivien, ja CSV, työkirja ja
leikepöydälle kopio ovat suodatettu taulukko sellaisenaan. Alareuna näyttää suodatetun määrän kaikkien rivien rinnalla
(`Yhteensä 120 / 4 660`).

Suodatetun sarakkeen otsikossa on pieni suodatinmerkki (napsauta sitä muuttaaksesi suodatinta). Taulukon yläreunassa
näkyy suodattimien määrä, **Valitse rivit** ja **Poista suodattimet**. Suodatus ei itse piilota mitään 3D-näkymästä:
**Valitse rivit** valitsee suodatetut osat, ja **Näytä vain nämä (I)** näyttää 3D:ssä vain ne. Suodattimet muistetaan
taulukoittain niin kauan kuin sovellus on auki; niitä ei tallenneta laitteellesi.

## Vienti

- **Excel (.xlsx)**: ryhmistä tulee Excelin jäsennystasot, luvut pysyvät lukuina.
- **CSV**: erotin ja desimaalimerkki kielen mukaan (suomeksi `;` ja `,`, englanniksi `,` ja `.`).

Tiedosto kirjoitetaan selaimessasi ja tallennetaan selaimen latausikkunalla.
