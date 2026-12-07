# Tietosuoja

**Mallisi ei lähde laitteeltasi.** Open Model Viewer on staattinen verkkosivu: ei palvelinta, joka voisi vastaanottaa
tiedostosi, ei käyttäjätiliä, ei analytiikkaa, ei evästeitä eikä kolmansien osapuolten fontteja tai skriptejä.

## Miten voit tarkistaa sen itse

- Sivusto lähettää Content-Security-Policy-otsakkeen, joka sallii yhteydet vain sen omaan osoitteeseen
  (`connect-src 'self'`). Selain valvoo sitä: edes ohjelmavirhe ei voisi lähettää mallia muualle.
- Avaa selaimen kehittäjätyökalujen **Network**-välilehti ja avaa malli: yksikään pyyntö ei lähde sivustolta.
- Lähdekoodi on julkinen, ja jokainen julkaisu buildataan GitHub Actionsissa.

## Mitä laitteellesi tallennetaan

| Missä | Mitä | Miksi | Miten poistat |
|---|---|---|---|
| Sivuston selaintallennustila (local storage) | Asetukset: kieli, teema ja rajat, paneelien koot ja valinnat (myös avatut ja suljetut ominaisuusjoukot), taulukon sarakkeet, ryhmittely ja arvo/summa-valinnat | Muistetaan seuraavalla kerralla | Tyhjennä sivuston tiedot selaimen asetuksista |

Taulukko päivitetään aina, kun sovellus alkaa tallentaa jotain uutta. Työpöytäsovellus tallentaa samat
asetukset ja niiden lisäksi 10 viimeksi avatun mallin polut ja ikkunansa paikan järjestelmän sovelluskansioon sekä suurten
mallien tiedot välimuistikansioon (**Tiedosto → Tyhjennä geometriavälimuisti** tyhjentää sen).

## Työpöytäsovellus

Työpöytäsovellus ei ota omia verkkoyhteyksiä, yhtä itse käynnistämääsi poikkeusta lukuun ottamatta: **Ohje →
Tarkista päivitykset…** lukee uusimman julkaisun `latest.json`in GitHubista ja lataa päivityksen vain, jos vastaat kyllä.
Ei tarkistuksia käynnistyksessä tai taustalla, ei telemetriaa. Windowsissa `-setup.exe`-asennusohjelma voi ladata
Microsoftin WebView2 Runtimen, sekin vain kyllä-vastauksella; `.msi` ei lataa mitään.

**Jos yhdistät tekoälyohjelman**, kuten [Clauden](./claude), se saa vastaukset siihen, mitä mallista kysyt, ja ne menevät
tekoälyn tarjoajalle. Mitään ei yhdistetä ennen kuin teet sen itse, eikä sovellus silloinkaan avaa verkkoporttia:
tekoälyohjelma toimii koneellasi ja puhuu sovellukselle paikallisen putken kautta.

## Tämä verkkosivusto

Dokumentaatiosivut noudattavat samoja sääntöjä: haku toimii selaimessasi, eikä mitään ladata muilta sivustoilta.
