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

Kieli vaihtuu yläpalkin **FI | EN** -valitsimesta. Ennen kuin valitset, kieli tulee selaimesta. Tilarivi ja taulukon
yhteensä-rivi kertovat, montako rakennusosaa kaikista avoimista malleista on näkyvissä.

## Liikkuminen

- Kierto: vedä. Näkymä kiertyy osoittimen alla olevan mallin kohdan ympäri; tyhjän kohdan päältä se kiertyy näkymän
  nykyisen keskipisteen ympäri. Näkymä pysähtyy, kun hiiri pysähtyy.
- Siirto: vedä hiiren rulla (keskipainike) tai oikea painike pohjassa, tai kahdella sormella.
- Zoomaus: rulla tai nipistys. Rulla zoomaa kursorin alla olevaa kohtaa kohti askelin, jotka pienenevät lähemmäs
  tultaessa: se hidastuu pinnan lähellä ja pysähtyy juuri sen eteen eikä mene läpi. Tyhjän kohdan päällä se jatkaa
  eteenpäin.
- Sovita koko malli tai valinta näkymään.

Piilotettuja ja läpinäkyviä osia ei huomioida: kierto ja zoomaus kohdistuvat osiin, jotka eivät ole läpinäkyviä.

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

## Rakennepuu ja näkyvyys

Vasemman reunan kuvakepalkista avautuvat **Rakenne**-paneeli (myös näppäimellä `[`) ja **Näkyvyys**-valikko. Kun viet
osoittimen kuvakkeen päälle, näet sen nimen ja pikanäppäimen.

Puun yläpuolen valikosta valitaan ryhmittely: sijainti (tontti → rakennus → kerros), kerroksittain, tyypeittäin,
järjestelmätyypeittäin tai malleittain. Malleittain jokainen avoin tiedosto on oma rivinsä, jonka alla ovat sen luokat
ja osat, joten koko mallin voi näyttää tai piilottaa yhdellä silmällä. Piilota tai eristä kerros, luokka, malli tai
valinta.

Rivin silmä näyttää tai piilottaa rivin. Jos rivi on yksi useista valituista, silmä näyttää tai piilottaa kaikki valitut.
Luokkaluettelossa Shift + klikkaus ruutuun vaihtaa myös edellisen klikatun ja tämän väliset luokat.

### Näkyvyys-valikko

- **Tilat** näyttää ja piilottaa huonetilojen kappaleet. Sovelluksen käynnistyessä ne ovat piilossa, koska ne peittävät
  huoneiden sisällön. Luokkaluettelon Tilat-ruutu on sama kytkin.
- **Muut läpinäkyviksi** himmentää kaiken muun kuin valinnan. Klikkaus, kierto ja zoomaus menevät himmeiden osien läpi
  muihin osiin. Valitse ensin osia. Kun toiminto on päällä, puusta tai taulukosta valitut osat jäävät näkyviin ja muut
  himmenevät; klikkaus 3D-näkymässä tai valinnan poisto ei muuta sitä. Sama kohta ottaa toiminnon pois päältä.
- **Näytä kaikki** (Shift + H) palauttaa kaiken piilotetun. Tilat jäävät niin kuin niiden kytkin on, eikä läpinäkyvyys
  mene pois päältä.

## Seuraavaksi

- [Tietojen talteenotto](./takeoff)
