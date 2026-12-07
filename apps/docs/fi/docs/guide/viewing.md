# Mallin katselu

::: info Keskeneräinen
Sivu täydentyy web-sovelluksen mukana. Painikkeiden nimet ovat samat kuin sovelluksessa.
:::

## Mallin avaus

Raahaa `.ifc`-tiedosto ikkunaan tai valitse **Avaa IFC**. Tuetut skeemat: IFC 2x3, IFC 4, IFC 4.3.
Malli näkyy jo, kun sitä vielä luetaan. **Lisää malli** avaa muita tiedostoja sen rinnalle (esimerkiksi ARK-, LVI- ja
sähkömallin yhdessä); jokaisella avoimella mallilla on yläpalkissa oma siru, jonka ×-painike sulkee sen.

Kokorajaa ei ole. Yli 300 Mt:n IFC-tiedostoista (kaikki avoimet mallit yhteensä) sovellus varoittaa, että avaaminen
voi olla hidasta ja viedä paljon muistia – yhteiskoko ja, jos järjestelmä sen kertoo, koneen muisti näkyvät – ja sinä
päätät: avaa, tai kun muita malleja on auki, **avaa rinnalle** tai **korvaa avoimet**, tai peruuta. Raja on asetus:
**Asetukset → Suuret mallit → Varoita yli … Mt**. Työpöytäsovellus avaa suuret mallit nopeammin.

Kieli vaihtuu yläpalkin **FI | EN** -valitsimesta. Ennen kuin valitset, kieli tulee selaimesta. Tilarivi
kertoo aina, montako osaa on valittuna ja montako on näkyvissä kaikista avoimista malleista; näkyvien määrä on myös
taulukon yhteensä-rivillä.

## Liikkuminen

- Kierto: vedä. Näkymä kiertyy osoittimen alla olevan mallin kohdan ympäri; tyhjän kohdan päältä se kiertyy näkymän
  nykyisen keskipisteen ympäri. Näkymä pysähtyy, kun hiiri pysähtyy.
- Siirto: vedä hiiren rulla (keskipainike) tai oikea painike pohjassa, tai kahdella sormella.
- Zoomaus: rulla tai nipistys. Rulla zoomaa kursorin alla olevaa kohtaa kohti askelin, jotka pienenevät lähemmäs
  tultaessa: se hidastuu pinnan lähellä ja pysähtyy juuri sen eteen eikä mene läpi. Tyhjän kohdan päällä se jatkaa
  eteenpäin.
- Sovita koko malli tai valinta näkymään.

Piilotettuja, läpinäkyviä ja pois leikattuja osia ei huomioida: kierto ja zoomaus kohdistuvat muihin osiin.

### Näkymäkuutio

3D-näkymän oikean yläkulman kuutio kääntyy kameran mukana. Klikkaa tahkoa (Ylä, Ala, Etu, Taka, Vasen, Oikea), reunaa tai
kulmaa katsoaksesi mallia siltä puolelta: kamera liukuu sinne ja sovittaa näkyvät osat näkymään. Etu katsoo pohjoiseen,
Ylä on pohjakuva pohjoinen ylöspäin. Tahkojen painikkeisiin pääsee myös näppäimistöllä.

## Valinta ja ominaisuudet

Klikkaa osaa valitaksesi sen; 3D-näkymässä Ctrl, Cmd tai Shift + klikkaus lisää osan valintaan tai poistaa sen.

Rakennepuussa ja taulukoissa valitaan useita rivejä kuten tiedostoluettelossa:

- Klikkaus: vain se rivi.
- Ctrl + klikkaus (Macissa Cmd): lisää rivin tai poistaa sen.
- Shift + klikkaus: kaikki rivit edellisestä klikatusta tähän, siinä järjestyksessä kuin ne näkyvät. Ctrl + Shift lisää
  ne valintaan.

Ryhmän rivi tarkoittaa kaikkia sen osia. Jos väli päättyy avatun ryhmän keskelle, vain välin rivit valitaan.

Osan klikkaus 3D-näkymässä tai rakennepuussa avaa oikealle ominaisuuspaneelin, jos ikkunassa on sille tilaa. Esc poistaa
valinnan ja sulkee paneelin; jos jokin työkalu on päällä, ensimmäinen Esc lopettaa sen. Kun paneeli avautuu, malli pysyy
ruudulla paikallaan tai siirtyy vain sen verran, että klikkaamasi kohta jää näkyviin.

Myös oikean reunan kuvake ja näppäin `]` avaavat ja sulkevat paneelin. Jos suljet sen niillä osan ollessa valittuna,
klikkaukset eivät enää avaa sitä, ennen kuin avaat sen itse.

Ominaisuuspaneeli näyttää osan
attribuutit, tyypin, materiaalin, luokituksen, järjestelmät, tasot, ominaisuusjoukot ja määrät. Luvut näytetään
SI-yksiköissä (m, m², m³, kg …), kun malli [kertoo niiden yksikön](./data-correctness.md#miten-luvut-lasketaan).

Kun mitään ei ole valittuna, paneeli näyttää, kuka kunkin avoimen mallin tiedoston on tehnyt, millä ohjelmalla ja
milloin, sekä sen IFC-version, niin kuin ne tiedostossa lukevat. Se, minkä tiedosto jättää tyhjäksi, jätetään pois.

### Osan tiedot näkymittäin

Kun valittuna on yksi osa, paneeli näyttää sen tiedot kolmessa näkymässä:

- **Tiedot**: mikä osa on (nimi, luokka, tyyppi, GlobalId ja muut attribuutit), missä se on (mallitiedosto, tontti,
  rakennus, kerros, tila) ja mihin se kuuluu (materiaali, luokitus, järjestelmä, tasot). Se, mitä mallissa ei
  kerrota, jää pois.
- **Määrät**: osan määräjoukot.
- **Ominaisuudet**: osan ominaisuusjoukot.

Osan tyypin, järjestelmän ja ylemmän ryhmän joukoissa on merkintä, kenen ne ovat; isäntien joukot ovat osan omien
alla. Näkymä säilyy, kun valitset toisen osan. Näkymä, johon osalla ei ole mitään, on himmeä.

**Haku** etsii kaikista näkymistä yhtä aikaa, myös isäntien joukoista, ja näyttää joukot ja ominaisuudet, joiden nimessä
tai arvossa on kirjoittamasi teksti. Arvoja etsitään sellaisina kuin ne näkyvät (`0,24`, englanniksi `0.24`). Teksti
säilyy, kun valitset toisen osan; Esc, rasti tai näkymän valinta tyhjentää sen.

Klikkaa joukon nimeä avataksesi tai sulkeaksesi sen. Se pysyy niin myös seuraavassa osassa, jolla on samanniminen joukko.
Haun vieressä oleva painike sulkee tai avaa näkymän kaikki joukot, myös myöhemmin valittavien osien: sulje
**Ominaisuudet**-näkymässä kaikki ja avaa vain tarvitsemasi joukot.

Näkymä sekä avatut ja suljetut joukot muistetaan laitteellasi.

Kopioi arvo tai nimi valitsemalla se hiirellä ja painamalla Ctrl + C (Macissa Cmd + C).

## Rakennepuu ja näkyvyys

Vasemman reunan kuvakepalkki on aina näkyvissä, ja kuvakkeiden järjestys on aina sama: **Rakenne**-paneeli (myös
näppäimellä `[`), **Läpinäkyvyys**-paneeli, **Kerrokset**-valikko sekä **Leikkaus**- ja **Mittaus**-työkalut. Kun viet osoittimen kuvakkeen
päälle, näet, mitä se tekee.

Puun yläpuolen kuvakkeista valitaan ryhmittely. Kun viet osoittimen kuvakkeen päälle, näet sen nimen. Jos avoimissa
malleissa ei ole ryhmittelyyn mitään, kuvake on himmeä ja kertoo syyn.

- **Sijainti**: tontti → rakennus → kerros.
- **Kerroksittain**: samannimiset kerrokset ovat yksi rivi, myös eri malleista.
- **Luokittain ja tyypeittäin**: yksi silmä näyttää tai piilottaa koko luokan, esimerkiksi kaikki ovet, ja myös tilat.
- **Materiaaleittain**: osa, jolla on useita materiaaleja, on jokaisen alla; ilman materiaalia olevat ovat viimeisenä.
- **Järjestelmätyypeittäin**: usean järjestelmän osa on jokaisen alla; ilman järjestelmää olevat ovat viimeisenä.
- **Tasoittain**: mallin tasot; usealla tasolla oleva osa on jokaisen alla; ilman tasoa olevat ovat viimeisenä.
- **Malleittain**: jokainen avoin tiedosto on oma rivinsä, joten yksi silmä näyttää tai piilottaa koko mallin.

Sijainnin mukaan ja kerroksittain kerroksen korkeusasema näkyy nimen perässä. Jos samannimisten kerrosten korkeusasemat
eroavat, niiden yhteisellä rivillä korkeusasemaa ei ole.

Ylin rivi tarkoittaa kaikkea, mitä puussa on: klikkaus valitsee kaiken, ja silmä näyttää tai piilottaa kaiken.

Rivin silmä näyttää tai piilottaa rivin. Jos rivi on yksi useista valituista, silmä näyttää tai piilottaa kaikki valitut.

### Haku puusta

Kirjoita puun yläpuolella olevaan kenttään: puuhun jäävät vain rivit, joiden nimi, tyyppi tai luokka vastaa hakua, sekä
niiden yläpuoliset rivit. Haku toimii kaikissa ryhmittelyissä. Esc kentässä tai kentän rasti palauttaa koko puun.

Haun aikana rivi tarkoittaa sitä, mitä sen alla näkyy: klikkaus kerrokseen valitsee vain kerroksen löydetyt osat, ja
kerroksen silmä piilottaa vain ne. Hakua vastaava luokka, tyyppi, materiaali, järjestelmä tai taso tulee mukaan
kokonaan. Jos yksittäisiä löytyneitä osia on yli 1 000, niiden ryhmät pysyvät kiinni ja nimen perässä on löytyneiden määrä.

### Tilat ja kaiken näyttäminen

Tilat eli huonetilojen kappaleet ovat piilossa, kun sovellus käynnistyy, koska ne peittävät huoneiden sisällön.
Luokittain ja tyypeittäin ryhmitellyssä puussa Tilat-rivin silmä näyttää ja piilottaa ne.

**Näytä kaikki** (Shift + H tai painike piilotettujen osien määrän vieressä) palauttaa näkymän ennalleen: kaikki piilotettu
ja kaikki kerrokset tulevat näkyviin, eikä mikään ole läpinäkyvää tai leikattu. Tilat jäävät niin kuin ne ovat.

### Läpinäkyvyys

**Läpinäkyvyys**-kuvake avaa saman puun, mutta siinä osia tehdään läpinäkyviksi, esimerkiksi katto tai seinä, jotta näet
niiden taakse. Ryhmittely, haku ja valinta ovat samat kuin rakennepuussa, mutta rivin painike on toinen:

- Täysi pallo: tavallinen. Klikkaus tekee rivin läpinäkyväksi.
- Katkoviivarengas: läpinäkyvä. Klikkaus palauttaa rivin ennalleen.
- Puolikas pallo: osittain läpinäkyvä. Klikkaus tekee koko rivin läpinäkyväksi.

Jos rivi on yksi useista valituista, painike vaihtaa kaikki valitut. Ylimmän rivin painike vaihtaa kaiken: jos haluat
jättää vain jotkin osat tavallisiksi, tee ensin kaikki läpinäkyväksi ja palauta sitten ne rivit.

Puun yläpuolen liukusäädin määrää, kuinka läpinäkyviä osat ovat; se on kaikille sama. Asetus muistetaan laitteellasi.

Valitut osat, myös 3D-näkymässä valitut, saa läpinäkyviksi tai takaisin ennalleen painikkeesta, joka on valittujen osien
määrän vieressä. Klikkaus, kierto ja zoomaus menevät läpinäkyvien osien läpi muihin osiin; valitse läpinäkyvä osa puusta
tai taulukosta.

### Kerrokset-valikko

Valikossa ovat avoimien mallien kerrokset ylhäältä alas; samannimiset kerrokset ovat yksi rivi. Klikkaus näyttää vain sen
kerroksen, ja valikko jää auki seuraavaa varten. Ctrl + klikkaus (Macissa Cmd) lisää kerroksen tai poistaa sen, Shift +
klikkaus näyttää kerrokset väliltä. Näkyvät kerrokset on merkitty, ja **Kaikki kerrokset** tuo loput takaisin.

Osat, jotka eivät ole missään kerroksessa (esimerkiksi maanpinta), ovat luettelon lopussa omalla rivillään **(ei
kerrosta)**. Ne näkyvät, kun se rivi tai kaikki kerrokset on valittu. Piilottamasi osat ja pois päältä olevat tilat pysyvät
piilossa, kun kerros vaihtuu.

## Leikkaus

Saksikuvake leikkaa mallin auki. Kun työkalu on päällä, 3D-näkymän alareunan pieni palkki kertoo, mitä voit tehdä
seuraavaksi.

- **Leikkaa pintaa pitkin:** klikkaa pintaa. Kaikki pinnan edessä oleva lähtee pois. Toisen pinnan klikkaus lisää uuden
  leikkauksen.
- **Leikkaa kerroksesta:** valitse palkista **Kerroksesta**. Kaikki, mikä on yli 1,2 m kerroksen lattian yläpuolella,
  lähtee pois.
- **Siirrä leikkausta:** vedä sen nuolesta, tai pidä Ctrl (Macissa myös Cmd) pohjassa ja pyöritä rullaa: ylöspäin leikkaus
  menee poispäin sinusta. Rulla siirtää viimeksi käytettyä leikkausta, jonka nuoli on kirkkain.
- **Käännä** poistaa näkyvistä toisen puolen, **Poista** poistaa viimeksi käytetyn leikkauksen ja **Poista kaikki** kaikki
  leikkaukset.

Esc, palkin × tai kuvake lopettaa työkalun, mutta leikkaukset jäävät: kuvake pysyy korostettuna, ja valitset osia ja
kierrät mallia kuten muutenkin. Pois leikattua ei voi klikata, vaan klikkaus osuu sen takana olevaan. Klikkaa kuvaketta
uudelleen, kun haluat jatkaa leikkaamista. Näytä kaikki (Shift + H) poistaa myös leikkaukset.

Umpinaisten osien leikkauspinta on täytetty. Suuressa mallissa täyttö tulee näkyviin, kun leikkauksen siirto pysähtyy.
Läpinäkyviä osia ja avoimia pintoja, kuten maanpintaa, ei täytetä.

Leikkaus muuttaa vain sitä, mitä näet: taulukot, niiden summat ja näkyvien osien määrä pysyvät samoina.

## Mittaus

Viivainkuvake mittaa kahden pisteen etäisyyden. Klikkaa ensimmäistä pistettä ja sitten toista: 3D-näkymän alareunan palkki
näyttää suoran etäisyyden sekä vaaka- ja pystyetäisyyden metreinä millimetrin tarkkuudella.

Ennen klikkausta merkki kertoo, mihin piste tarttuu: **neliö** kulmaan, **rengas** reunaan ja **pieni piste** pintaan. Vie
osoitin lähelle kulmaa tai reunaa, niin piste tarttuu siihen. Piilotettuja, läpinäkyviä ja pois leikattuja osia ei mitata,
mutta leikkauspinnan reunoihin voi tarttua.

Seuraava klikkaus aloittaa uuden mitan. **Poista** poistaa pisteet. Esc, palkin × tai kuvake lopettaa työkalun, ja mitta
häviää.

Työpöytäsovelluksen oma moottori tallentaa suurten mallien muodot noin millimetrin tarkkuudella, joten niissä mitta voi
heittää millimetrin.

## Seuraavaksi

- [Tietojen talteenotto](./takeoff)
