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

Piilotettuja osia ei huomioida: kierto ja zoomaus kohdistuvat siihen, mitä näet.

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

### Kun ominaisuuksia on paljon

Kun valittuna on yksi osa, paneelin yläreunasta löytyvät apuvälineet:

- **Etsi** näyttää joukot ja ominaisuudet, joiden nimessä tai arvossa on kirjoittamasi teksti. Arvoja etsitään
  sellaisina kuin ne näkyvät (`0,24`, englanniksi `0.24`). Haku kattaa myös isäntien ja ylempien ryhmien joukot. Teksti
  säilyy, kun valitset toisen osan; Esc tyhjentää sen.
- **Kaikki / Suosikit**: vie osoitin ominaisuuden päälle ja merkitse se suosikiksi tähdestä. **Suosikit** näyttää vain
  ne, jokaisesta osasta ja mallista, jossa niitä on. Isännän tai ylemmän ryhmän kautta tuleva ominaisuus on oma
  suosikkinsa, erillään osan omasta samannimisestä.
- Klikkaa joukon nimeä avataksesi tai sulkeaksesi sen. Se pysyy niin myös seuraavassa osassa, jolla on samanniminen
  joukko. **Suosikit**-valinnan vieressä oleva painike sulkee tai avaa kaikki näkyvät joukot.

Suosikit sekä avatut ja suljetut joukot muistetaan laitteellasi. Paneeli toimii myös näppäimistöllä: sarkaimella pääsee
tähtiinkin.

## Rakennepuu ja näkyvyys

Puu näyttää projekti → tontti → rakennus → kerros → osat. Piilota tai eristä kerros, luokka tai valinta.

Rivin silmä näyttää tai piilottaa rivin. Jos rivi on yksi useista valituista, silmä näyttää tai piilottaa kaikki valitut.
Luokkaluettelossa Shift + klikkaus ruutuun vaihtaa myös edellisen klikatun ja tämän väliset luokat.

## Seuraavaksi

- [Tietojen talteenotto](./takeoff)
