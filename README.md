# Gravity Calendar: Suomen gravity-kisat ja tapahtumat

Selainpohjainen sovellus, joka kokoaa Suomen gravity-maastopyöräilytapahtumat yhteen paikkaan. Etusivulla on kausi 2027, ja kausi 2026 löytyy osoitteesta `/2026/`. Sovellus hakee ajantasaisen sääennusteen tapahtumapaikoille.

## Sovelluksen linkki

GitHub: [tengska/gravity-calendar](https://github.com/tengska/gravity-calendar)

Netlify: [gravitycalendar.netlify.app](https://gravitycalendar.netlify.app/)

## Ominaisuudet

- **Kaudet** - kuluva kausi etusivulla, aiemmat omissa poluissaan
- **Kauden rata** - kauden kisat yhdellä silmäyksellä, merkistä pääsee kisan korttiin
- **Kalenterivienti** - yksittäinen kisa Google-kalenteriin tai .ics-tiedostona, koko kausi .ics-tiedostona
- **Teemanvalitsin** - vaalea/tumma teema, valittavissa kaikilla laitteilla; valinta tallentuu selaimeen ja oletusarvona käytetään laitteen järjestelmäasetusta
- **Suodattimet** - filtteröi sarjan, lajin, kuukauden ja tilan mukaan
- **Lajittelu** - järjestä tapahtumat päivämäärän tai sarjan mukaan
- **Tekstihaku** - etsi tapahtumia nimen, paikan tai järjestäjän perusteella
- **Kortti-, lista- ja karttanäkymä** - kolme eri tapaa tarkastella tapahtumia (kartta Leaflet-kirjastolla)
- **Kuukausierottimet** - tapahtumat ryhmitellään kuukauden mukaan kaikissa näkymissä
- **Sääennuste** - hakee Open-Meteo API:sta reaaliaikaisen sääennusteen tapahtumapaikoille (max 16 vrk)
- **Historiallinen sää** - näyttää viime vuoden sään samoille päiville, kun ennuste ei ole saatavilla
- **Ehdota tapahtumaa / Palaute** - lomakkeet Netlify Forms -palvelulla
- **Suodattimien tyhjennys** - nollaa kaikki suodattimet yhdellä klikkauksella
- **Animaatiot** - korttien sisääntulo- ja scroll-animaatiot, hover-efektit
- **Responsiivinen** - toimii mobiililla ja työpöydällä

## Teknologiat

- **HTML5, CSS3, JavaScript**
- **jQuery 3.7.1** - DOM-käsittely, tapahtumakuuntelijat, AJAX-kutsut
- **Bootstrap 5.3.3 + Bootstrap Icons** - UI-komponentit (modaalit, napit, lomakkeet, grid), sekä sisäänrakennettu vaalea/tumma-teematuki (`data-bs-theme`)
- **Leaflet 1.9.4** - interaktiivinen karttanäkymä OpenStreetMap-pohjalla
- **AOS 2.3.4** - Animate On Scroll -kirjasto
- **Open-Meteo API** - ilmainen sää-API (ei vaadi API-avainta)
- **Google Fonts** - Outfit + Space Mono

## Teemanvalitsin

Oikeassa yläkulmassa oleva painike vaihtaa sivun `<html>`-elementin `data-bs-theme`-attribuutin arvoksi `light` tai `dark`. CSS-muuttujat (`style.css`, `:root`) on määritelty molemmille teemoille, ja Bootstrapin omat komponentit (modaalit, sulkemispainikkeet) seuraavat samaa attribuuttia automaattisesti. Valinta tallennetaan `localStorage`-avaimeen `gc-theme`, ja ensimmäisellä käynnillä käytetään selaimen `prefers-color-scheme`-asetusta. Teeman asetus tapahtuu heti `<head>`:ssä ennen sivun piirtoa, jotta väärä teema ei välähdä latauksen aikana.

## API-kutsut

1. **data/events-VUOSI.json** - kauden staattinen tapahtumatiedosto (`$.getJSON`)
2. **Open-Meteo Forecast API** - `https://api.open-meteo.com/v1/forecast` (live REST API)
3. **Open-Meteo Archive API** - `https://archive-api.open-meteo.com/v1/archive` (historiallinen säädata)

## Tietolähteet

| Sarja | Lähde |
|-------|-------|
| Suomi DH Cup | [pyoraily.fi](https://pyoraily.fi/tapahtumat-ja-kilpailut/suomi-dh-cup/) |
| Finnish Enduro Cup | [eba.mtb-enduro.fi](https://eba.mtb-enduro.fi/kilpailut/) |
| MTB Rally | [mtbrally.com](https://www.mtbrally.com/fi/calendar) |
| Säädata | [Open-Meteo](https://open-meteo.com/) |
| Karttadata | [OpenStreetMap](https://www.openstreetmap.org/) |

## Projektin rakenne

```
/
  index.html      # Kuluva kausi (Bootstrap-komponentit, jQuery/Leaflet/AOS CDN)
  2026/index.html # Kauden 2026 arkisto
  style.css       # Tyylit (CSS-muuttujat molemmille teemoille + Bootstrap-ylikirjoitukset)
  app.js          # Sovelluslogiikka (jQuery AJAX, filtterit, sää, teemanvalitsin)
  data/           # Tapahtumatiedot kausittain (events-2026.json, events-2027.json)
  README.md       # Tämä tiedosto
```

## Tapahtumadatan päivittäminen

Tapahtumatiedot ovat `data`-kansiossa, yksi tiedosto kautta kohden. Päivittäminen:

1. Muokkaa kauden tiedostoa, esim. `data/events-2027.json`, GitHubissa
2. Netlify julkaisee muutoksen automaattisesti

Kun ilmoittautuminen avautuu, lisää linkki kenttään `registrationUrl`. Valinnaiset kentät:

- `championship`: `"confirmed"` (SM-kilpailu) tai `"planned"` (SM-status vahvistamatta)
- `note`: lyhyt huomio kortille

Sivu lukee kauden `<html data-season="2027">`-attribuutista. Kun kausi vaihtuu, kopioi `index.html` vuoden kansioon ja lisää kopioon `data-archive="true"` (mallina `2026/index.html`).

## Tekijä

Karla Tengström

## Tulevaisuuden parannusehdotukset

- **GitHub Action** - automaattinen events.json-päivitys, joka tarkistaa lähdesivustot muutoksien tai uusien tapahtumien varalta ja päivittää datan ilman manuaalista työtä
- **Kansainväliset kisat** - laajentaminen kattamaan myös kansainväliset gravity-tapahtumat (esim. UCI DH World Cup, EWS)
