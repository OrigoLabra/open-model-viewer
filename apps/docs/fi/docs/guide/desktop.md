# Työpöytäsovellus

Työpöytäsovelluksessa on sama käyttöliittymä kuin web-sovelluksessa, mutta IFC-tiedosto luetaan natiivisti: selaimen
muistiraja ei rajoita, joten 1–2 Gt:n mallit aukeavat tavallisella kannettavalla.

## Lataus

Lataa asennuspaketti [uusimmasta julkaisusta](https://github.com/OrigoLabra/open-model-viewer/releases/latest):

| Järjestelmä | Tiedosto |
|---|---|
| macOS 11+ | `.dmg` (`_universal`: kaikki Macit; `_aarch64`: vain Apple-siru) |
| Windows 10/11 | `.msi` (suositeltu, myös Intune/GPO) tai `-setup.exe` (ei vaadi järjestelmänvalvojan oikeuksia) |
| Linux | `.AppImage` tai `.deb` |

## Asennuspaketteja ei ole vielä allekirjoitettu

Asennuspaketteja ei vielä allekirjoiteta Applen tai Microsoftin varmenteilla, joten järjestelmä varoittaa niistä
ensimmäisellä kerralla. Lähdekoodi ja buildaus ovat julkisia: jokainen asennuspaketti buildataan GitHub Actionsissa
tagatusta commitista.

**macOS.** Avaa `.dmg` ja vedä sovellus Ohjelmat-kansioon. Ensimmäisellä käynnistyksellä macOS ilmoittaa, ettei se
voi varmistaa kehittäjää. Valitse **Valmis**, avaa **Järjestelmäasetukset → Tietosuoja ja turvallisuus**, vieritä
alas ja valitse **Avaa silti** Open Model Viewerin kohdalla. Tämä tehdään vain kerran.

**Windows.** SmartScreen näyttää ilmoituksen "Windows suojasi tietokonettasi". Valitse **Lisätietoja → Suorita silti**.

**Linux.** Tee AppImagesta suoritettava (`chmod +x Open.Model.Viewer*.AppImage`) ja käynnistä se, tai asenna
`.deb` komennolla `sudo apt install ./Open.Model.Viewer*.deb`.

## Mallien avaaminen

**Tiedosto → Avaa…** (⌘O / Ctrl+O), **Avaa viimeaikainen** ja tiedoston kaksoisnapsautus Finderissa tai
Resurssienhallinnassa avaavat mallin avoimien tilalle. **Tiedosto → Lisää malli…** (⇧⌘O / Ctrl+Shift+O) ja
**Lisää malli** -painike avaavat sen niiden rinnalle. Kerralla valitut tai raahatut tiedostot avautuvat yhdessä.
Ikkunaan raahattu tiedosto lisätään, jos malleja on auki; **Shift** pohjassa se korvaa ne.

Suuret mallit avautuvat natiivimoottorilla, joka pitää geometrian levyllä; pienemmät kuten web-sovelluksessa.
Molempia voi olla auki yhtä aikaa, myös kaksi suurta mallia. Mitään ei estetä: kun mallit yhdessä ylittäisivät
varoitusrajan, sovellus kertoo niiden yhteiskoon ja koneen muistin, ja sinä päätät – **avaa rinnalle**, **korvaa
avoimet** tai peruuta. Molemmat rajat ovat asetuksia: **Asetukset → Suuret mallit → Varoita yli … Mt** ja
**Natiivimoottori alkaen … Mt** (oletus 100 Mt; poista valinta, niin kaikki mallit avataan kuten web-sovelluksessa).

Valikot ja ikkunat noudattavat sovelluksen kieltä (yläpalkin **FI | EN**); ennen kuin valitset, järjestelmän kieltä.

## Isot mallit

Ensimmäinen avaus muuntaa IFC-tiedoston kompaktiin muotoon ja tallentaa sen välimuistiin. Saman, muuttumattoman
tiedoston seuraava avaus ohittaa muunnoksen.

**WebView2 (Windows).** Sovellus tarvitsee Microsoft Edge WebView2 Runtimen, joka on yleensä jo valmiina Windows
10/11:ssä. Jos se puuttuu, `.msi` pysähtyy ilmoitukseen: asenna se ensin
[Microsoftin sivulta](https://developer.microsoft.com/microsoft-edge/webview2/). `-setup.exe` kysyy, ladataanko se
Microsoftilta, ja lataa sen vain, jos vastaat kyllä.

## Päivitykset

Lataa uusi versio [julkaisusivulta](https://github.com/OrigoLabra/open-model-viewer/releases) ja asenna se vanhan
päälle.

Sovellus ottaa verkkoyhteyden vain, kun valitset **Ohje → Tarkista päivitykset…**. Julkaisuissa ei ole vielä tiedostoja,
joita se etsii, joten toistaiseksi se vain kertoo, ettei tarkistus onnistunut. Kun ne tulevat: jos uudempi versio on
olemassa, se näyttää version ja sen muutokset ja kysyy, ladataanko ja asennetaanko se; lataus tarkistetaan projektin
allekirjoitusta vasten ennen asennusta. Käynnistyksessä tai taustalla ei tarkisteta mitään, eikä sovellus lähetä
mitään muuta minnekään.
