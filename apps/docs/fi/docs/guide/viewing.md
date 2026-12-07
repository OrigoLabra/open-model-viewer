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

Ominaisuuspaneeli näyttää osan
attribuutit, tyypin, materiaalin, luokituksen, järjestelmät, ominaisuusjoukot ja määrät. Mitat näytetään metreinä,
m²:nä ja m³:nä mallin omista yksiköistä riippumatta.

### Osan tiedot näkymittäin

Kun valittuna on yksi osa, paneeli näyttää sen tiedot kolmessa näkymässä:

- **Tiedot**: mikä osa on (nimi, luokka, tyyppi, GlobalId ja muut attribuutit), missä se on (mallitiedosto, tontti,
  rakennus, kerros, tila) ja mihin se kuuluu (materiaali, luokitus, järjestelmä). Se, mitä mallissa ei kerrota, jää pois.
- **Määrät**: osan määräjoukot.
- **Ominaisuudet**: osan ominaisuusjoukot.

Osan tyypin, järjestelmän ja ylemmän ryhmän joukoissa on merkintä, kenen ne ovat; isäntien joukot ovat osan omien
alla. Näkymä säilyy, kun valitset toisen osan. Näkymä, johon osalla ei ole mitään, on himmeä.

**Etsi** hakee kaikista näkymistä yhtä aikaa, myös isäntien joukoista, ja näyttää joukot ja ominaisuudet, joiden nimessä
tai arvossa on kirjoittamasi teksti. Arvoja etsitään sellaisina kuin ne näkyvät (`0,24`, englanniksi `0.24`). Teksti
säilyy, kun valitset toisen osan; Esc tai näkymän valinta tyhjentää sen.

Klikkaa joukon nimeä avataksesi tai sulkeaksesi sen. Se pysyy niin myös seuraavassa osassa, jolla on samanniminen joukko.
Haun vieressä oleva painike sulkee tai avaa näkymän kaikki joukot, myös myöhemmin valittavien osien: sulje
**Ominaisuudet**-näkymässä kaikki ja avaa vain tarvitsemasi joukot.

Näkymä sekä avatut ja suljetut joukot muistetaan laitteellasi.

Kopioi arvo tai nimi valitsemalla se hiirellä ja painamalla Ctrl + C (Macissa Cmd + C).

## Rakennepuu ja näkyvyys

Vasemman reunan kuvakepalkki on aina näkyvissä, ja kuvakkeiden järjestys on aina sama: **Rakenne**-paneeli (myös
näppäimellä `[`), **Näkyvyys**-valikko, **Kerrokset**-valikko ja **Leikkaus**-työkalu. Kun viet osoittimen kuvakkeen
päälle, näet, mitä se tekee.

Puun yläpuolen valikosta valitaan ryhmittely: sijainti (tontti → rakennus → kerros), kerroksittain, tyypeittäin,
järjestelmätyypeittäin tai malleittain. Malleittain jokainen avoin tiedosto on oma rivinsä, jonka alla ovat sen luokat
ja osat, joten koko mallin voi näyttää tai piilottaa yhdellä silmällä. Piilota tai eristä kerros, luokka, malli tai
valinta.

Rivin silmä näyttää tai piilottaa rivin. Jos rivi on yksi useista valituista, silmä näyttää tai piilottaa kaikki valitut.
Luokkaluettelossa Shift + klikkaus ruutuun vaihtaa myös edellisen klikatun ja tämän väliset luokat.

### Näkyvyys-valikko

- **Tilat** näyttää ja piilottaa huonetilojen kappaleet. Sovelluksen käynnistyessä ne ovat piilossa, koska ne peittävät
  huoneiden sisällön. Luokkaluettelon Tilat-ruutu on sama kytkin.
- **Valinta läpinäkyväksi** himmentää valitut osat, esimerkiksi katon tai seinän, jotta näet niiden taakse. Klikkaus,
  kierto ja zoomaus menevät himmeiden osien läpi muihin osiin. Osia voi himmentää lisää yksi kerrallaan. Himmeä osa
  valitaan puusta tai taulukosta, ja sama kohta palauttaa sen ennalleen.
- **Muut läpinäkyviksi** toimii toisin päin: kaikki muu kuin valinta himmenee. Kun toiminto on päällä, puusta tai
  taulukosta valitut osat jäävät näkyviin ja muut himmenevät; klikkaus 3D-näkymässä tai valinnan poisto ei muuta sitä.
  Sama kohta ottaa toiminnon pois päältä.
- **Näytä kaikki** (Shift + H) palauttaa näkymän ennalleen: kaikki piilotettu ja kaikki kerrokset tulevat näkyviin, eikä
  mikään ole läpinäkyvää tai leikattu. Tilat jäävät niin kuin niiden kytkin on.

Kumpikin läpinäkyvyys vaatii, että jotain on valittuna. Vain toinen on päällä kerrallaan: toisen valinta lopettaa toisen.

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

## Seuraavaksi

- [Tietojen talteenotto](./takeoff)
