/**
 * ============================================
 * GRAVITY CALENDAR — app.js
 * Suomen gravity-tapahtumat kausittain
 *
 * Projekti 3: JS-sovellus ulkoisia kirjastoja käyttäen
 * - jQuery: DOM-käsittely, tapahtumakuuntelijat, AJAX
 * - Bootstrap 5: UI-komponentit (modaalit, kortit, napit)
 * - Leaflet: Karttanäkymä
 * - Open-Meteo API: Sääennusteet
 *
 * Tekijä: Karla
 * ============================================
 */

// ============================================
// 1. SOVELLUKSEN TILA (muuttujat)
// ============================================

// Kaikki tapahtumat JSON-tiedostosta
var allEvents = [];
// Suodatetut tapahtumat näytettäväksi
var filteredEvents = [];
// Välimuisti sään API-vastauksille (vältetään turhat kutsut)
var weatherCache = {};
// Nykyinen näkymätila: 'cards', 'list' tai 'map'
var currentView = 'cards';
// Sisältösegmentti: 'races', 'events' tai 'all'
var currentSegment = 'all';
// Jono sään pikakuvauksille korteissa
var weatherQueue = [];
// Leaflet-karttaobjekti
var leafletMap = null;
// Karttamerkkien ryhmä
var mapMarkers = [];
// Estää suodatinpaneelin sulkeutumisen heti avauksen jälkeen mobiilissa
var filterExpandedByUser = false;
var filterGuardTimer = null;

// Kausi luetaan sivun <html data-season> -attribuutista.
// Arkistosivulla (data-archive) kausi on jo ajettu.
var season = document.documentElement.getAttribute('data-season');
var isArchive = document.documentElement.hasAttribute('data-archive');
// Tilasuodattimen oletus: 'upcoming' tai tyhjä (näytä kaikki)
var defaultStatus = '';

// Bootstrap-modaali-instanssit (alustetaan kun DOM valmis)
var weatherBsModal = null;
var suggestBsModal = null;
var calendarBsModal = null;
var feedbackBsModal = null;
// Bootstrap Toast -instanssi ilmoituksille
var appToast = null;

// Monivalintakenttien oletustekstit
var multiSelectDefaults = {
  'filter-series':     'Kaikki sarjat',
  'filter-discipline': 'Kaikki lajit',
  'filter-month':      'Kaikki kuukaudet',
  'filter-status':     'Kaikki'
};


/**
 * Näyttää Bootstrap Toast -ilmoituksen sivun alareunassa.
 * Käyttää Bootstrapin Toast-komponenttia.
 */
function showToast(message) {
  $('#toast-body').text(message);
  if (appToast) appToast.show();
}


// ============================================
// 1b. TEEMANVALITSIN (vaalea/tumma)
// ============================================

/**
 * Asettaa teeman <html data-bs-theme> -attribuuttiin, päivittää
 * valitsimen ikonin/tekstin ja tallentaa valinnan localStorageen.
 */
function setTheme(theme) {
  document.documentElement.setAttribute('data-bs-theme', theme);
  localStorage.setItem('gc-theme', theme);
  var isLight = theme === 'light';
  var newTitle = isLight ? 'Tumma teema' : 'Vaalea teema';
  $('#theme-toggle-icon').attr('class', isLight ? 'bi bi-moon-stars-fill' : 'bi bi-sun-fill');
  var toggleEl = $('#theme-toggle').attr('aria-label', isLight ? 'Vaihda tummaan teemaan' : 'Vaihda vaaleaan teemaan')[0];

  // Bootstrap-tooltip säilöö otsikon alustushetkellä data-bs-original-title
  // -attribuuttiin ja poistaa title-attribuutin (jotta selaimen oma
  // tooltip ei näy Bootstrap-tooltipin päällä). Jos tooltip on jo
  // alustettu, päivitetään vain sen sisältö — title-attribuuttia EI saa
  // asettaa uudelleen, se toisi selaimen natiivin tooltipin takaisin.
  var tooltip = bootstrap.Tooltip.getInstance(toggleEl);
  if (tooltip) {
    tooltip._config.title = newTitle;
    tooltip.setContent({ '.tooltip-inner': newTitle });
  } else {
    toggleEl.setAttribute('title', newTitle);
  }
}

/**
 * Vaihtaa nykyisen teeman vastakohtaiseksi.
 */
function toggleTheme() {
  var current = document.documentElement.getAttribute('data-bs-theme');
  setTheme(current === 'light' ? 'dark' : 'light');
}


// ============================================
// 2. TAPAHTUMADATAN LATAUS (jQuery AJAX)
// ============================================

/**
 * Lataa kauden tapahtumatiedot data-kansiosta
 * käyttäen jQueryn $.getJSON-metodia (AJAX-kutsu).
 */
function loadEvents() {
  $.getJSON('/data/events-' + season + '.json')
    .done(function(data) {
      // Päivitetään jokaisen tapahtuman tila (tuleva/mennyt)
      allEvents = $.map(data, function(event) {
        return updateEventStatus(event);
      });

      // Järjestetään alkupäivämäärän mukaan
      allEvents.sort(function(a, b) {
        return parseDate(a.dateStart) - parseDate(b.dateStart);
      });

      // Piilotetaan latausanimaatio jQueryllä
      $('#loading').addClass('d-none');

      // Rakennetaan suodattimet ja kauden yhteenveto datan pohjalta
      buildFilterOptions();
      renderSeasonHero();

      // Suodatetaan ja renderöidään tapahtumat
      applyFilters();
    })
    .fail(function(jqXHR, textStatus, errorThrown) {
      // Näytetään virheviesti jos lataus epäonnistuu
      console.error('Tapahtumien lataus epäonnistui:', textStatus, errorThrown);
      $('#loading').html('<p class="text-danger">Tapahtumien lataus epäonnistui. Yritä päivittää sivu.</p>');
    });
}


// ============================================
// 3. SÄÄ-API (jQuery AJAX — Open-Meteo)
// ============================================

/**
 * Hakee sääennusteen tietylle sijainnille Open-Meteo API:sta.
 * Open-Meteo on ilmainen eikä vaadi API-avainta.
 * Käyttää jQueryn $.ajax-metodia AJAX-kutsuun.
 */
function fetchWeather(lat, lon, dateStart, dateEnd) {
  // Tarkistetaan löytyykö data välimuistista
  var cacheKey = lat + ',' + lon + ',' + dateStart + ',' + dateEnd;
  if (weatherCache[cacheKey]) {
    // Palautetaan välimuistista jQuery Deferred -objektina
    return $.Deferred().resolve(weatherCache[cacheKey]).promise();
  }

  // Rakennetaan API-osoite parametreilla
  var url = 'https://api.open-meteo.com/v1/forecast'
    + '?latitude=' + lat
    + '&longitude=' + lon
    + '&daily=temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,weathercode,windspeed_10m_max'
    + '&timezone=Europe/Helsinki'
    + '&start_date=' + dateStart
    + '&end_date=' + dateEnd;

  // jQuery AJAX -kutsu sää-API:lle
  return $.ajax({
    url: url,
    dataType: 'json'
  }).done(function(data) {
    // Tallennetaan vastaus välimuistiin
    weatherCache[cacheKey] = data;
  });
}

/**
 * Hakee viime vuoden historiallisen sään samoille kalenteripäiville.
 * Käytetään tapahtumille jotka ovat yli 16 päivän päässä.
 */
function fetchHistoricalWeather(lat, lon, dateStart, dateEnd) {
  // Lasketaan viime vuoden päivämäärät
  var startYear = parseDate(dateStart).getFullYear();
  var lastYearStart = dateStart.replace(startYear, startYear - 1);
  var lastYearEnd = dateEnd.replace(parseDate(dateEnd).getFullYear(), startYear - 1);

  var cacheKey = 'hist-' + lat + ',' + lon + ',' + lastYearStart + ',' + lastYearEnd;
  if (weatherCache[cacheKey]) {
    return $.Deferred().resolve(weatherCache[cacheKey]).promise();
  }

  // Historiallisen sään API-osoite
  var url = 'https://archive-api.open-meteo.com/v1/archive'
    + '?latitude=' + lat
    + '&longitude=' + lon
    + '&start_date=' + lastYearStart
    + '&end_date=' + lastYearEnd
    + '&daily=temperature_2m_max,temperature_2m_min,precipitation_sum,weathercode,windspeed_10m_max'
    + '&timezone=Europe/Helsinki';

  return $.ajax({
    url: url,
    dataType: 'json'
  }).done(function(data) {
    weatherCache[cacheKey] = data;
  });
}

/**
 * Muuntaa WMO-sääkoodin kuvaukseksi ja emojiksi.
 * WMO = World Meteorological Organization.
 */
function weatherCodeToInfo(code) {
  var weatherMap = {
    0:  { emoji: '☀️', text: 'Selkeä' },
    1:  { emoji: '🌤️', text: 'Melko selkeä' },
    2:  { emoji: '⛅', text: 'Puolipilvinen' },
    3:  { emoji: '☁️', text: 'Pilvinen' },
    45: { emoji: '🌫️', text: 'Sumua' },
    48: { emoji: '🌫️', text: 'Huurtavaa sumua' },
    51: { emoji: '🌧️', text: 'Heikkoa tihkua' },
    53: { emoji: '🌧️', text: 'Tihkua' },
    55: { emoji: '🌧️', text: 'Tiheää tihkua' },
    61: { emoji: '🌧️', text: 'Heikkoa sadetta' },
    63: { emoji: '🌧️', text: 'Sadetta' },
    65: { emoji: '🌧️', text: 'Voimakasta sadetta' },
    66: { emoji: '🌨️', text: 'Jäätävää sadetta' },
    67: { emoji: '🌨️', text: 'Voimakasta jäätävää sadetta' },
    71: { emoji: '❄️', text: 'Heikkoa lumisadetta' },
    73: { emoji: '❄️', text: 'Lumisadetta' },
    75: { emoji: '❄️', text: 'Voimakasta lumisadetta' },
    77: { emoji: '❄️', text: 'Lumijyväsiä' },
    80: { emoji: '🌦️', text: 'Heikkoja kuuroja' },
    81: { emoji: '🌦️', text: 'Kuuroja' },
    82: { emoji: '🌦️', text: 'Voimakkaita kuuroja' },
    85: { emoji: '🌨️', text: 'Lumikuuroja' },
    86: { emoji: '🌨️', text: 'Voimakkaita lumikuuroja' },
    95: { emoji: '⛈️', text: 'Ukkosta' },
    96: { emoji: '⛈️', text: 'Ukkosta ja rakeita' },
    99: { emoji: '⛈️', text: 'Voimakasta ukkosta' }
  };
  return weatherMap[code] || { emoji: '🌡️', text: 'Tuntematon' };
}


// ============================================
// 4. MONIVALINTA-APUFUNKTIOT (jQuery)
// ============================================

/**
 * Luo suodattimien vaihtoehdot kauden tapahtumista. Suodatin, jossa olisi
 * alle kaksi vaihtoehtoa, piilotetaan, koska sillä ei voi rajata mitään.
 */
function buildFilterOptions() {
  var months = ['Tammi','Helmi','Maalis','Huhti','Touko','Kesä','Heinä','Elo','Syys','Loka','Marras','Joulu'];
  var fields = {
    series: { get: function(e) { return e.series; }, order: ['Suomi DH Cup', 'Finnish Enduro Cup', 'MTB Rally', 'Muu', 'Tapahtumat/Muut'],
      labels: { 'Tapahtumat/Muut': 'Muut tapahtumat' }, short: { 'Suomi DH Cup': 'DH Cup', 'Finnish Enduro Cup': 'FEC', 'Tapahtumat/Muut': 'Muut' } },
    discipline: { get: function(e) { return e.discipline; }, order: ['Downhill', 'Enduro', 'Other'], labels: { Other: 'Muu' }, short: {} },
    month: { get: function(e) { return String(parseDate(e.dateStart).getMonth() + 1); }, order: [], labels: {}, short: {} },
    status: { get: function(e) { return e.status; }, order: ['upcoming', 'past', 'cancelled'],
      labels: { upcoming: 'Tulevat', past: 'Menneet', cancelled: 'Perutut' }, short: {} }
  };
  $.each(months, function(i, name) {
    fields.month.order.push(String(i + 1));
    fields.month.labels[i + 1] = name + 'kuu';
    fields.month.short[i + 1] = name;
  });

  $.each(fields, function(key, field) {
    var present = $.map(allEvents, field.get);
    var values = $.grep(field.order, function(v) { return $.inArray(v, present) !== -1; });
    var $menu = $('#filter-' + key + ' .multi-select-menu').empty();
    $.each(values, function(i, v) {
      var label = field.labels[v] || v;
      $('<button type="button" class="multi-select-option" role="checkbox" aria-checked="false">')
        .attr('data-value', v).attr('data-short', field.short[v] || label).text(label).appendTo($menu);
    });
    $('.filter-group-' + key).toggleClass('is-unused', values.length < 2);
  });

  // Kisat/Tapahtumat-valinta tarvitaan vain, jos kaudella on molempia
  var races = $.grep(allEvents, function(e) { return e.competition !== false; }).length;
  $('html').toggleClass('no-segments', races === 0 || races === allEvents.length);

  // Kesken kauden näytetään oletuksena tulevat, muuten koko kausi
  var hasUpcoming = $.grep(allEvents, function(e) { return e.status === 'upcoming'; }).length > 0;
  defaultStatus = hasUpcoming ? 'upcoming' : '';
  applyDefaultStatus();
}

/** Merkitsee vaihtoehdon valituksi tai poistaa valinnan. */
function setChecked($option, checked) {
  $option.toggleClass('checked', checked).attr('aria-checked', String(checked));
}

/** Palauttaa tilasuodattimen oletusvalintaan. */
function applyDefaultStatus() {
  $('#filter-status .multi-select-option').each(function() {
    setChecked($(this), $(this).attr('data-value') === defaultStatus);
  });
  updateTriggerText('filter-status');
}

/**
 * Palauttaa taulukon valituista arvoista monivalintakomponentista.
 * Käyttää jQueryn valitsimia ja .map()-metodia.
 */
function getSelectedValues(containerId) {
  return $('#' + containerId + ' .multi-select-option.checked')
    .map(function() {
      return $(this).attr('data-value');
    })
    .get(); // .get() muuntaa jQuery-objektin tavalliseksi taulukoksi
}

/**
 * Päivittää monivalinnan nappulatekstin valintojen mukaan.
 * Näyttää nimet 1-2 valinnalle, lukumäärän 3+:lle.
 */
function updateTriggerText(containerId) {
  var defaultText = multiSelectDefaults[containerId];
  var $container = $('#' + containerId);
  var $trigger = $container.find('.multi-select-trigger');
  var $selected = $container.find('.multi-select-option.checked');

  if ($selected.length === 0) {
    // Ei valintoja — näytetään oletusteksti
    $trigger.text(defaultText).removeClass('has-selection');
  } else if ($selected.length <= 2) {
    // 1-2 valintaa — näytetään lyhytnimet
    var names = $selected.map(function() {
      return $(this).data('short') || $(this).data('value');
    }).get();
    $trigger.text(names.join(', ')).addClass('has-selection');
  } else {
    // 3+ valintaa — näytetään lukumäärä
    $trigger.text($selected.length + ' valittu').addClass('has-selection');
  }
}


// ============================================
// 5. SUODATUSLOGIIKKA
// ============================================

/**
 * Suodattaa tapahtumat kaikkien aktiivisten suodattimien
 * perusteella ja renderöi tulokset uudelleen.
 */
function applyFilters() {
  // Mobiilissa: estetään filtteripaneelin automaattinen sulkeutuminen
  if ($(window).width() <= 600 && $('#filters-section').hasClass('expanded')) {
    filterExpandedByUser = true;
    clearTimeout(filterGuardTimer);
    filterGuardTimer = setTimeout(function() { filterExpandedByUser = false; }, 500);
  }

  // Haetaan kaikkien suodattimien arvot jQueryllä
  var series     = getSelectedValues('filter-series');
  var discipline = getSelectedValues('filter-discipline');
  var month      = getSelectedValues('filter-month');
  var status     = getSelectedValues('filter-status');
  var sortBy     = $('#filter-sort').val();
  var search     = $('#filter-search').val().toLowerCase().trim();

  // Suodatetaan tapahtumat ehdoilla
  filteredEvents = $.grep(allEvents, function(event) {
    // Segmentti: kisat vs tapahtumat vs kaikki
    if (currentSegment === 'races' && event.competition === false) return false;
    if (currentSegment === 'events' && event.competition !== false) return false;
    // Sarjasuodatin
    if (series.length > 0 && $.inArray(event.series, series) === -1) return false;
    // Lajisuodatin
    if (discipline.length > 0 && $.inArray(event.discipline, discipline) === -1) return false;
    // Kuukausisuodatin
    if (month.length > 0) {
      var eventMonth = String(parseDate(event.dateStart).getMonth() + 1);
      if ($.inArray(eventMonth, month) === -1) return false;
    }
    // Tilasuodatin
    if (status.length > 0 && $.inArray(event.status, status) === -1) return false;
    // Tekstihaku
    if (search) {
      var searchTarget = (
        event.name + ' ' + event.location + ' ' +
        event.city + ' ' + event.organizer + ' ' + event.series
      ).toLowerCase();
      if (searchTarget.indexOf(search) === -1) return false;
    }
    return true;
  });

  // Järjestetään valitun vaihtoehdon mukaan
  if (sortBy === 'date-desc') {
    filteredEvents.sort(function(a, b) { return parseDate(b.dateStart) - parseDate(a.dateStart); });
  } else if (sortBy === 'series') {
    filteredEvents.sort(function(a, b) {
      return a.series.localeCompare(b.series) || parseDate(a.dateStart) - parseDate(b.dateStart);
    });
  } else {
    filteredEvents.sort(function(a, b) { return parseDate(a.dateStart) - parseDate(b.dateStart); });
  }

  // Lasketaan aktiivisten suodattimien määrä
  var activeCount = 0;
  if (currentSegment !== 'all') activeCount++;
  if (series.length > 0)     activeCount++;
  if (discipline.length > 0) activeCount++;
  if (month.length > 0)      activeCount++;
  if (status.join() !== defaultStatus) activeCount++;
  if (sortBy !== 'date-asc') activeCount++;
  if (search !== '')         activeCount++;

  // Näytetään/piilotetaan tyhjennä-nappi jQueryllä
  if (activeCount > 0) {
    $('#btn-reset-filters').text('Tyhjennä (' + activeCount + ')').removeClass('d-none');
  } else {
    $('#btn-reset-filters').addClass('d-none');
  }

  // Päivitetään mobiili-toggle -teksti
  var segmentLabels = { races: 'Kisat', events: 'Tapahtumat', all: 'Kaikki' };
  var segmentSuffix = currentSegment !== 'all' ? ' · ' + segmentLabels[currentSegment] : '';
  var badgeHtml = activeCount > 0 ? ' <span class="filter-badge">(' + activeCount + ')</span>' : '';
  $('#filter-toggle span:first').html('Suodattimet' + badgeHtml + segmentSuffix);

  // Renderöidään suodatetut tapahtumat
  renderEvents(filteredEvents);
}

/**
 * Päivittää tapahtuman tilan (tuleva/mennyt) nykyisen päivämäärän mukaan.
 * Ei ylikirjoita manuaalisesti asetettua 'cancelled'-tilaa.
 */
function updateEventStatus(event) {
  // Kopioidaan tapahtumaobjekti jQueryn $.extend-metodilla
  var updated = $.extend({}, event);
  if (updated.status === 'cancelled') return updated;

  var today = new Date();
  today.setHours(0, 0, 0, 0);
  var endDate = parseDate(updated.dateEnd);
  endDate.setHours(23, 59, 59, 999);

  // Asetetaan tila päivämäärän perusteella
  updated.status = endDate < today ? 'past' : 'upcoming';
  return updated;
}


// ============================================
// 6. RENDERÖINTI (jQuery DOM-käsittely)
// ============================================

/**
 * Renderöi tapahtumakortit tai -rivit ruudukkoon.
 * Käyttää jQueryä DOM-elementtien luontiin ja lisäämiseen.
 */
function renderEvents(events) {
  // Tyhjennetään ruudukko jQueryllä
  var $grid = $('#events-grid');
  $grid.empty();
  weatherQueue = [];

  // Karttanäkymä — erillinen renderöinti
  if (currentView === 'map') {
    $grid.addClass('d-none');
    $('#map-container').removeClass('d-none');
    $('#empty-state').addClass('d-none');
    $('#results-count').text(formatCount(events));
    renderMap(events);
    return;
  }

  // Kortti- tai listanäkymä
  $('#map-container').addClass('d-none');
  $grid.removeClass('d-none');

  // Vaihdetaan CSS-luokka listanäkymälle
  if (currentView === 'list') {
    $grid.addClass('list-view');
  } else {
    $grid.removeClass('list-view');
  }

  // Päivitetään tulosmääräteksti
  $('#results-count').text(formatCount(events));

  // Näytetään tyhjä tila jos ei tuloksia
  if (events.length === 0) {
    $('#empty-state').removeClass('d-none');
    return;
  }
  $('#empty-state').addClass('d-none');

  // Luodaan kortit/rivit jQueryn $.each-iteraatiolla
  var lastMonth = null;
  $.each(events, function(index, event) {
    // Kuukausierottaja — ryhmittelee tapahtumat kuukausittain
    var eventMonth = parseDate(event.dateStart).getMonth();
    var eventYear = parseDate(event.dateStart).getFullYear();
    var monthKey = eventYear + '-' + eventMonth;
    if (monthKey !== lastMonth) {
      lastMonth = monthKey;
      // Luodaan erottajaelementti jQueryllä — AOS fade-right animaatio
      $('<div>')
        .addClass('month-divider')
        .attr('data-aos', 'fade-right')
        .text(formatMonthYear(event.dateStart))
        .appendTo($grid);
    }

    // Luodaan tapahtuma-elementti näkymän mukaan
    var $el = currentView === 'list' ? createEventRow(event) : createEventCard(event);
    $el.appendTo($grid);
  });

  // Päivitetään AOS jotta uudet elementit animoidaan
  if (typeof AOS !== 'undefined') AOS.refresh();

  // Alustetaan Bootstrap Tooltips uusille dynaamisille elementeille
  // Mobiilissa (kosketusnäyttö) ei käytetä tooltippejä — hover ei toimi järkevästi
  if (!('ontouchstart' in window)) {
    $('#events-grid [title]').each(function() {
      new bootstrap.Tooltip(this, { trigger: 'hover', placement: 'top' });
    });
  }

  // Käynnistetään sään pikakuvausten lataus
  processWeatherQueue(0);
}

/**
 * Luo yksittäisen tapahtumakortin jQuery-elementtinä.
 * Käyttää Bootstrap-tyylejä kortin ulkoasuun.
 */
function createEventCard(event) {
  // Luodaan korttielementti jQueryn $() -syntaksilla
  // AOS-attribuutit lisäävät scroll-animaation (Animate On Scroll -kirjasto)
  var $card = $('<div>').addClass('event-card').attr({ id: 'event-' + event.id, tabindex: -1 }).attr('data-aos', 'fade-up');
  if (event.status === 'cancelled') $card.addClass('cancelled');
  if (event.status === 'past' && !isArchive) $card.addClass('past');

  // Määritetään sarjan väriluokka
  var seriesClass = getSeriesClass(event.series);
  var dateDisplay = formatDateRange(event.dateStart, event.dateEnd);
  var countdown = getCountdown(event.dateStart, event.status);

  // Rakennetaan kortin HTML-sisältö
  var html = '';
  // Sarjatunnus (Bootstrap Badge -tyylinen)
  html += '<div class="card-tags"><span class="badge card-series ' + seriesClass + '">' + event.seriesShort + '</span>' + eventNotes(event) + '</div>';
  html += '<h3 class="card-name">' + event.name + '</h3>';
  html += '<p class="card-location">'
    + event.location
    + (event.city ? ' <span class="city">· ' + event.city + '</span>' : '')
    + '</p>';
  if (event.organizer) {
    html += '<p class="card-organizer">' + event.organizer + '</p>';
  }

  // Päivämäärärivi
  var dateMuted = event.status !== 'upcoming';
  html += '<p class="card-date' + (dateMuted ? ' date-muted' : '') + '"><i class="bi bi-calendar3"></i> ' + dateDisplay + '</p>';
  if (countdown) {
    var noRegistration = event.competition !== false && !event.registrationUrl;
    html += '<p class="card-countdown">' + countdown + (noRegistration ? ' · Ilmoittautuminen ei ole vielä auki' : '') + '</p>';
  }
  if (event.note) html += '<p class="card-note">' + event.note + '</p>';

  // Painikkeet — käytetään Bootstrapin btn-luokkia
  var hasWeather = event.status === 'upcoming' && isWithinForecastRange(event);
  var hasClimate = event.status === 'upcoming' && !isWithinForecastRange(event);

  html += '<div class="card-actions">';
  if (event.registrationUrl && event.status === 'upcoming') {
    html += '<a href="' + event.registrationUrl + '" target="_blank" rel="noopener" class="btn btn-outline-success btn-sm">Ilmoittaudu</a>';
  }
  if (event.resultsUrl && event.status === 'past' && event.competition !== false) {
    html += '<a href="' + event.resultsUrl + '" target="_blank" rel="noopener" class="btn btn-outline-warning btn-sm">Tulokset</a>';
  }
  if (event.websiteUrl) {
    html += '<a href="' + event.websiteUrl + '" target="_blank" rel="noopener" class="btn btn-outline-secondary btn-sm">Lisätiedot</a>';
  }
  if (event.status === 'cancelled') {
    html += '<span class="btn btn-outline-danger btn-sm disabled">Peruttu</span>';
  }
  if (event.status === 'upcoming') {
    html += '<a href="https://www.google.com/maps?q=' + event.lat + ',' + event.lon + '" target="_blank" rel="noopener" class="btn btn-outline-secondary btn-sm btn-icon" title="Näytä kartalla" aria-label="Näytä kartalla"><i class="bi bi-geo-alt"></i></a>';
    html += '<button type="button" class="btn btn-outline-secondary btn-sm btn-icon btn-calendar" title="Lisää kalenteriin" aria-label="Lisää kalenteriin"><i class="bi bi-calendar-plus"></i></button>';
  }
  if (hasWeather) {
    html += '<button class="btn btn-outline-secondary btn-sm btn-weather" data-event-id="' + event.id + '"><i class="bi bi-cloud-sun"></i> Sää</button>';
  } else if (hasClimate) {
    html += '<button class="btn btn-outline-secondary btn-sm btn-climate" data-event-id="' + event.id + '" title="Viime vuoden sää samoille päiville"><i class="bi bi-thermometer-half"></i> Sää</button>';
  }
  html += '</div>';

  // Sään pikakuvaus-alue kortissa
  html += '<div class="card-weather-mini d-none" id="weather-mini-' + event.id + '"></div>';

  // Asetetaan HTML jQueryn .html()-metodilla
  $card.html(html);

  // Lisätään tapahtumakuuntelijat jQueryn .on()-metodilla
  $card.find('.btn-weather').on('click', function() { showWeatherModal(event); });
  $card.find('.btn-calendar').on('click', function() { showCalendarModal(event); });
  $card.find('.btn-climate').on('click', function() { showClimateModal(event); });

  // Lisätään lähiajan tapahtumat sääjonoon
  if (event.status === 'upcoming' && isWithinDays(event.dateStart, 7)) {
    weatherQueue.push(event);
  }

  return $card;
}

/**
 * Luo tiiviin listarivirin tapahtumalle (listanäkymä).
 */
function createEventRow(event) {
  // AOS fade-up animaatio listariveille
  var $row = $('<div>').addClass('event-row').attr({ id: 'event-' + event.id, tabindex: -1 }).attr('data-aos', 'fade-up');
  if (event.status === 'cancelled') $row.addClass('cancelled');
  if (event.status === 'past' && !isArchive) $row.addClass('past');

  var seriesClass = getSeriesClass(event.series);
  var dateDisplay = formatDateRange(event.dateStart, event.dateEnd);
  var html = '';

  // Päivämääräsarake
  var rowDateMuted = event.status !== 'upcoming';
  html += '<div class="row-date' + (rowDateMuted ? ' date-muted' : '') + '"><i class="bi bi-calendar3"></i> ' + dateDisplay + '</div>';
  // Sarjatunnus
  html += '<span class="row-series badge card-series ' + seriesClass + '">' + event.seriesShort + '</span>';
  // Tapahtumatiedot
  html += '<div class="row-info">';
  html += '<span class="row-name">' + event.name + '</span>' + (event.championship === 'planned' ? eventNotes(event) : '');
  html += '<span class="row-location">' + event.location;
  if (event.city) html += ' · ' + event.city;
  html += '</span>';
  html += '</div>';

  // Toimintopainikkeet
  var hasWeather = event.status === 'upcoming' && isWithinForecastRange(event);
  var hasClimate = event.status === 'upcoming' && !isWithinForecastRange(event);

  if (event.status === 'past' || event.status === 'cancelled') {
    html += '<div class="row-actions row-actions-wide">';
    if (event.status === 'past' && event.resultsUrl && event.competition !== false) {
      html += '<a href="' + event.resultsUrl + '" target="_blank" rel="noopener" class="row-btn-register row-btn-results">Tulokset</a>';
    } else if (event.status === 'cancelled') {
      html += '<span class="row-cancelled-label">Peruttu</span>';
    } else if (event.websiteUrl) {
      html += '<a href="' + event.websiteUrl + '" target="_blank" rel="noopener" class="row-btn-register">Lisätiedot</a>';
    } else {
      html += '<span class="row-action-empty"></span>';
    }
    html += '</div>';
  } else {
    html += '<div class="row-actions">';
    if (event.registrationUrl) {
      html += '<a href="' + event.registrationUrl + '" target="_blank" rel="noopener" class="row-btn-register row-btn-signup">Ilmoittaudu</a>';
    } else {
      html += '<a href="' + event.websiteUrl + '" target="_blank" rel="noopener" class="row-btn-register row-btn-info">Lisätiedot</a>';
    }
    html += '<a href="https://www.google.com/maps?q=' + event.lat + ',' + event.lon + '" target="_blank" rel="noopener" class="btn-map" title="Näytä kartalla" aria-label="Näytä kartalla"><i class="bi bi-geo-alt"></i></a>';
    html += '<button type="button" class="btn-calendar" title="Lisää kalenteriin" aria-label="Lisää kalenteriin"><i class="bi bi-calendar-plus"></i></button>';
    if (hasWeather) {
      html += '<button class="btn-weather" title="Näytä sääennuste" aria-label="Näytä sääennuste"><i class="bi bi-cloud-sun"></i></button>';
    } else if (hasClimate) {
      html += '<button class="btn-climate" title="Viime vuoden sää" aria-label="Viime vuoden sää"><i class="bi bi-thermometer-half"></i></button>';
    } else {
      html += '<span class="row-action-empty"></span>';
    }
    html += '</div>';
  }

  $row.html(html);

  // jQuery-kuuntelijat napeille
  $row.find('.btn-weather').on('click', function() { showWeatherModal(event); });
  $row.find('.btn-calendar').on('click', function() { showCalendarModal(event); });
  $row.find('.btn-climate').on('click', function() { showClimateModal(event); });

  return $row;
}


// ============================================
// 7. SÄÄ-KÄYTTÖLIITTYMÄ (Bootstrap-modaalit)
// ============================================

/**
 * Näyttää sääennustemodaalin tapahtumalle.
 * Avaa Bootstrap-modaalin ja hakee sään AJAX-kutsulla.
 */
function showWeatherModal(event) {
  // Näytetään latausanimaatio modaalissa
  $('#weather-body').html(
    '<div class="text-center py-3">'
    + '<div class="spinner-border text-success" role="status"></div>'
    + '<p class="text-muted mt-2">Haetaan säätietoja...</p>'
    + '</div>'
  );
  // Avataan Bootstrap-modaali
  weatherBsModal.show();

  // Haetaan säädata jQuery AJAX -kutsulla
  fetchWeather(event.lat, event.lon, event.dateStart, event.dateEnd)
    .done(function(data) { renderWeatherModal(data, event); })
    .fail(function() {
      $('#weather-body').html('<p class="text-danger">Säätietojen haku epäonnistui. Ennuste on saatavilla vain seuraavalle 16 päivälle.</p>');
    });
}

/**
 * Renderöi sääennustedatan modaalin sisältöön.
 */
function renderWeatherModal(data, event) {
  var html = '';
  html += '<div class="weather-modal-header mb-3">';
  html += '<h5><i class="bi bi-cloud-sun"></i> Sääennuste: ' + event.location + '</h5>';
  html += '<p class="text-muted small">' + event.name + '</p>';
  html += '</div>';

  // Käydään jokainen ennustepäivä läpi
  if (data.daily && data.daily.time) {
    $.each(data.daily.time, function(i, date) {
      var weatherInfo = weatherCodeToInfo(data.daily.weathercode[i]);
      var maxTemp = Math.round(data.daily.temperature_2m_max[i]);
      var minTemp = Math.round(data.daily.temperature_2m_min[i]);
      var precipProb = data.daily.precipitation_probability_max[i];
      var wind = Math.round(data.daily.windspeed_10m_max[i]);

      html += '<div class="weather-day">';
      html += '<span class="weather-day-date">' + formatShortDate(date) + '</span>';
      html += '<span class="weather-day-icon">' + weatherInfo.emoji + '</span>';
      html += '<span class="weather-day-temps"><span class="fw-bold">' + maxTemp + '°</span> / <span class="text-muted">' + minTemp + '°</span></span>';
      html += '<span class="weather-day-info">' + weatherInfo.text + ' · 💧 ' + precipProb + ' % · 💨 ' + wind + ' km/h</span>';
      html += '</div>';
    });
  } else {
    html += '<p class="text-muted">Ennuste ei ole vielä saatavilla tälle ajankohdalle.</p>';
  }

  html += '<p class="weather-notice text-muted fst-italic mt-3" style="font-size:0.7rem">Ennuste: Open-Meteo. Luotettavuus heikkenee yli 7 päivän päähän.</p>';
  // Asetetaan HTML jQueryllä
  $('#weather-body').html(html);
}

/**
 * Näyttää viime vuoden historialliset säätiedot.
 */
function showClimateModal(event) {
  $('#weather-body').html(
    '<div class="text-center py-3">'
    + '<div class="spinner-border text-success" role="status"></div>'
    + '<p class="text-muted mt-2">Haetaan viime vuoden säätietoja...</p>'
    + '</div>'
  );
  weatherBsModal.show();

  var lastYear = parseDate(event.dateStart).getFullYear() - 1;
  fetchHistoricalWeather(event.lat, event.lon, event.dateStart, event.dateEnd)
    .done(function(data) { renderClimateModal(data, event, lastYear); })
    .fail(function() {
      $('#weather-body').html('<p class="text-danger">Historiallisten säätietojen haku epäonnistui.</p>');
    });
}

/**
 * Renderöi historialliset säätiedot modaaliin.
 */
function renderClimateModal(data, event, lastYear) {
  var currentYear = lastYear + 1;
  var html = '';
  html += '<div class="weather-modal-header mb-3">';
  html += '<h5><i class="bi bi-thermometer-half"></i> Sää viime vuonna: ' + event.location + '</h5>';
  html += '<p class="text-muted small">' + event.name + '</p>';
  html += '</div>';

  if (data.daily && data.daily.time && data.daily.time.length > 0) {
    $.each(data.daily.time, function(i, date) {
      var displayDate = date.replace(lastYear.toString(), currentYear.toString());
      var weatherInfo = weatherCodeToInfo(data.daily.weathercode[i]);
      var maxTemp = Math.round(data.daily.temperature_2m_max[i]);
      var minTemp = Math.round(data.daily.temperature_2m_min[i]);
      var precip = Math.round(data.daily.precipitation_sum[i] * 10) / 10;
      var wind = Math.round(data.daily.windspeed_10m_max[i]);

      html += '<div class="weather-day">';
      html += '<span class="weather-day-date">' + formatShortDate(displayDate) + '</span>';
      html += '<span class="weather-day-icon">' + weatherInfo.emoji + '</span>';
      html += '<span class="weather-day-temps"><span class="fw-bold">' + maxTemp + '°</span> / <span class="text-muted">' + minTemp + '°</span></span>';
      html += '<span class="weather-day-info">' + weatherInfo.text + ' · 💧 ' + precip + ' mm · 💨 ' + wind + ' km/h</span>';
      html += '</div>';
    });
  } else {
    html += '<p class="text-muted">Historiallisia tietoja ei saatavilla.</p>';
  }

  html += '<p class="weather-notice text-muted fst-italic mt-3" style="font-size:0.7rem">Sää ' + lastYear + ' samoina päivinä. Tämä ei ole ennuste, mutta kertoo, millaista säätä ajankohtana voi olla.</p>';
  $('#weather-body').html(html);
}

/**
 * Lataa sään pikakuvauksen yksittäiselle kortille.
 */
function loadWeatherMini(event) {
  fetchWeather(event.lat, event.lon, event.dateStart, event.dateStart)
    .done(function(data) {
      if (data.daily && data.daily.time && data.daily.time.length > 0) {
        var $miniEl = $('#weather-mini-' + event.id);
        if ($miniEl.length === 0) return;
        var weatherInfo = weatherCodeToInfo(data.daily.weathercode[0]);
        var maxTemp = Math.round(data.daily.temperature_2m_max[0]);
        var precip = data.daily.precipitation_probability_max[0];
        // Asetetaan pikakuvauksen sisältö ja näytetään jQuery fadeIn -animaatiolla
        $miniEl.html(
          '<span class="weather-day-icon">' + weatherInfo.emoji + '</span>'
          + '<span class="weather-temp">' + maxTemp + ' °C</span>'
          + '<span class="weather-desc">' + weatherInfo.text + ' · 💧 ' + precip + ' %</span>'
        ).hide().removeClass('d-none').fadeIn(400);

      }
    });
}

/**
 * Käsittelee sääjonon portaittaisilla viiveillä.
 */
function processWeatherQueue(index) {
  if (index >= weatherQueue.length) return;
  loadWeatherMini(weatherQueue[index]);
  setTimeout(function() { processWeatherQueue(index + 1); }, 200);
}


// ============================================
// 7b. KAUDEN YHTEENVETO JA KALENTERIVIENTI
// ============================================

/**
 * Näyttää seuraavan kisan ja piirtää kauden kisat alamäkiratana.
 * Radan merkistä pääsee kisan korttiin.
 */
function renderSeasonHero() {
  var $course = $('#course');
  if ($course.length === 0) return;

  var races = $.grep(allEvents, function(e) { return e.competition !== false && e.status !== 'cancelled'; });
  var next = $.grep(races, function(e) { return e.status === 'upcoming'; })[0];

  if (next) {
    var started = daysUntil(next.dateStart) <= 0;
    $('#next-event').empty()
      .append($('<span class="next-label">').text(started ? 'Käynnissä nyt' : 'Seuraava kisa'))
      .append($('<strong>').text(next.name))
      .append($('<span>').text(next.location + ', ' + formatDateRange(next.dateStart, next.dateEnd)))
      .append(started ? '' : $('<span class="next-days">').text(getCountdown(next.dateStart, next.status)));
  } else {
    $('#next-event').text('Kausi ' + season + ' on ajettu.');
    $('#btn-season-ics').addClass('d-none');
  }

  if (races.length === 0) { $('#course-scroll, .course-legend').addClass('d-none'); return; }

  // Rata laskee vasemmalta oikealle, pieni vuorottelu tekee siitä maaston
  var points = $.map(races, function(e, i) {
    var t = races.length > 1 ? i / (races.length - 1) : 0;
    return { x: (i + 0.25) / races.length * 100, y: 36 + t * 46 + (i % 2 ? -3 : 3) };
  });
  var line = 'M0 30 ' + $.map(points, function(p) { return 'L' + p.x.toFixed(2) + ' ' + p.y.toFixed(2); }).join(' ') + ' L100 90';
  $course.css('--slots', races.length).html(
    '<svg class="course-line" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">'
    + '<path class="course-ground" d="' + line + ' L100 100 L0 100 Z"/><path class="course-track" d="' + line + '"/></svg>'
  );
  $.each(races, function(i, e) {
    $('<a class="course-stop">')
      .attr('href', '#event-' + e.id)
      .addClass(getSeriesClass(e.series))
      .toggleClass('is-sm', e.championship === 'confirmed')
      .toggleClass('is-past', e.status === 'past')
      .toggleClass('is-next', e === next)
      .css({ left: points[i].x + '%', top: points[i].y + '%' })
      .append($('<span class="stop-date">').text(formatDateRange(e.dateStart, e.dateEnd).replace(/\d{4}$/, '')))
      .append($('<span class="stop-name">').text(e.location.replace(/ Bike ?park$/i, '')))
      .append($('<span class="visually-hidden">').text(', ' + e.name))
      .on('click', function(ev) { ev.preventDefault(); goToEvent(e); })
      .appendTo($course);
  });

  // Kapealla näytöllä vieritetään rata seuraavan kisan kohdalle
  var $next = $course.find('.is-next');
  if ($next.length) $('#course-scroll').scrollLeft($next[0].offsetLeft - 24);
}

/** Vierittää kisan korttiin. Nollaa suodattimet, jos ne piilottavat kortin. */
function goToEvent(event) {
  if (currentView === 'map') { currentView = 'cards'; setActiveView(); renderEvents(filteredEvents); }
  if (!document.getElementById('event-' + event.id)) {
    resetFilters();
    if (event.status !== defaultStatus) {
      setChecked($('#filter-status .multi-select-option'), false);
      updateTriggerText('filter-status');
      applyFilters();
    }
  }
  var el = document.getElementById('event-' + event.id);
  if (!el) return;
  el.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'center' });
  el.focus({ preventScroll: true });
  $(el).addClass('highlight');
  setTimeout(function() { $(el).removeClass('highlight'); }, 2200);
}

/** Muuntaa päivän kalenterimuotoon VVVVKKPP. addDays siirtää päivää. */
function toCalendarDate(dateStr, addDays) {
  var d = parseDate(dateStr);
  d.setDate(d.getDate() + (addDays || 0));
  return d.getFullYear() + ('0' + (d.getMonth() + 1)).slice(-2) + ('0' + d.getDate()).slice(-2);
}

function eventPlace(event) {
  return event.location + (event.city ? ', ' + event.city : '');
}

/** Google-kalenterin lisäyslinkki. Koko päivän tapahtuman loppupäivä ei sisälly väliin. */
function googleCalendarUrl(event) {
  return 'https://calendar.google.com/calendar/render?' + $.param({
    action: 'TEMPLATE',
    text: event.name,
    dates: toCalendarDate(event.dateStart) + '/' + toCalendarDate(event.dateEnd, 1),
    location: eventPlace(event),
    details: event.websiteUrl || ''
  });
}

/** Lataa tapahtumat iCalendar-tiedostona. */
function downloadIcs(events, filename) {
  function esc(s) { return String(s).replace(/\\/g, '\\\\').replace(/([,;])/g, '\\$1').replace(/\n/g, '\\n'); }
  // Standardi sallii rivillä enintään 75 tavua, pidemmät rivit taitetaan
  function fold(line) {
    var out = '', bytes = 0;
    $.each(Array.from(line), function(i, ch) {
      var size = new Blob([ch]).size;
      if (bytes + size > 73) { out += '\r\n '; bytes = 1; }
      out += ch; bytes += size;
    });
    return out;
  }
  var stamp = new Date().toISOString().replace(/[-:]|\.\d+/g, '');
  var lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Gravity Calendar//FI', 'CALSCALE:GREGORIAN'];
  $.each(events, function(i, e) {
    lines.push('BEGIN:VEVENT', 'UID:' + e.id + '@gravitycalendar', 'DTSTAMP:' + stamp,
      'DTSTART;VALUE=DATE:' + toCalendarDate(e.dateStart), 'DTEND;VALUE=DATE:' + toCalendarDate(e.dateEnd, 1),
      'SUMMARY:' + esc(e.name), 'LOCATION:' + esc(eventPlace(e)));
    if (e.websiteUrl) lines.push('URL:' + e.websiteUrl);
    lines.push('END:VEVENT');
  });
  lines.push('END:VCALENDAR');

  var url = URL.createObjectURL(new Blob([$.map(lines, fold).join('\r\n') + '\r\n'], { type: 'text/calendar;charset=utf-8' }));
  var $a = $('<a>').attr({ href: url, download: filename }).appendTo('body');
  $a[0].click();
  $a.remove();
  setTimeout(function() { URL.revokeObjectURL(url); }, 10000);
}

/** Avaa kalenterivalinnan yhdelle tapahtumalle. */
function showCalendarModal(event) {
  $('#calendar-event').empty()
    .append($('<strong>').text(event.name)).append('<br>')
    .append(document.createTextNode(eventPlace(event) + ', ' + formatDateRange(event.dateStart, event.dateEnd)));
  $('#calendar-google').attr('href', googleCalendarUrl(event));
  $('#calendar-ics').off('click').on('click', function() { downloadIcs([event], event.id + '.ics'); });
  calendarBsModal.show();
}


// ============================================
// 8. APUFUNKTIOT
// ============================================

// Käyttäjä on pyytänyt laitteeltaan vähemmän liikettä
var reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Lukee päivän (VVVV-KK-PP) paikallisena aikana. new Date() tulkitsisi sen
 * UTC-ajaksi, jolloin päivä voisi vaihtua Suomen ulkopuolella.
 */
function parseDate(dateStr) {
  var p = dateStr.split('-');
  return new Date(p[0], p[1] - 1, p[2]);
}

/** Päiviä tästä päivästä annettuun päivään. */
function daysUntil(dateStr) {
  var today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((parseDate(dateStr) - today) / (1000 * 60 * 60 * 24));
}

/** Tulosmäärä, esim. "8 kisaa" tai "1 tapahtuma". */
function formatCount(events) {
  var onlyRaces = events.length > 0 && $.grep(events, function(e) { return e.competition === false; }).length === 0;
  if (events.length === 1) return onlyRaces ? '1 kisa' : '1 tapahtuma';
  return events.length + (onlyRaces ? ' kisaa' : ' tapahtumaa');
}

/** Sulkee avoimet suodatinvalikot. */
function closeMenus() {
  $('.multi-select.open').removeClass('open').find('.multi-select-trigger').attr('aria-expanded', 'false');
}

/** Merkitsee nykyisen näkymän painikkeen aktiiviseksi. */
function setActiveView() {
  $.each(['cards', 'list', 'map'], function(i, v) {
    $('#view-' + v).toggleClass('active', v === currentView).attr('aria-pressed', String(v === currentView));
  });
}

/** Luo Bootstrap-modaalin, jos se on sivulla (arkistossa on vain osa). */
function makeModal(id) {
  var el = document.getElementById(id);
  return el ? new bootstrap.Modal(el) : null;
}

/** SM-tieto ja muut huomiot kortille. */
function eventNotes(event) {
  var html = '';
  if (event.championship === 'planned') html += '<span class="tag tag-planned">SM-status vahvistamatta</span>';
  return html;
}

/**
 * Palauttaa sarjan CSS-luokan nimen.
 */
function getSeriesClass(series) {
  if (series === 'Suomi DH Cup') return 'series-dh';
  if (series === 'Finnish Enduro Cup') return 'series-enduro';
  if (series === 'Tapahtumat/Muut') return 'series-events';
  if (series === 'Muu') return 'series-muu';
  return 'series-rally';
}

/**
 * Muotoilee päivämäärävälin suomalaiseen muotoon (pp.kk.–pp.kk.vvvv).
 */
function formatDateRange(start, end) {
  var s = parseDate(start);
  var e = parseDate(end);
  var sDay = s.getDate();
  var eDay = e.getDate();
  var sMonth = s.getMonth() + 1;
  var eMonth = e.getMonth() + 1;
  var year = s.getFullYear();
  if (start === end) return sDay + '.' + sMonth + '.' + year;
  if (sMonth === eMonth) return sDay + '.–' + eDay + '.' + sMonth + '.' + year;
  return sDay + '.' + sMonth + '.–' + eDay + '.' + eMonth + '.' + year;
}

/**
 * Muotoilee lyhyen päivämäärän (viikonpäivä + pvm).
 */
function formatShortDate(dateStr) {
  var d = parseDate(dateStr);
  var days = ['Su', 'Ma', 'Ti', 'Ke', 'To', 'Pe', 'La'];
  return days[d.getDay()] + ' ' + d.getDate() + '.' + (d.getMonth() + 1) + '.';
}

/**
 * Laskee lähtölaskennan tapahtuman alkuun.
 */
function getCountdown(dateStart, status) {
  if (status === 'past' || status === 'cancelled') return null;
  var diffDays = daysUntil(dateStart);
  if (diffDays === 0) return 'Tänään!';
  if (diffDays === 1) return 'Huomenna!';
  if (diffDays < 0) return null;
  return diffDays + ' päivän päästä';
}

/**
 * Onko koko tapahtuma sääennusteen (16 vrk) sisällä? Käynnissä oleva
 * tapahtuma lasketaan mukaan.
 */
function isWithinForecastRange(event) {
  return daysUntil(event.dateEnd) >= 0 && daysUntil(event.dateEnd) <= 15;
}

/**
 * Tarkistaa, alkaako tapahtuma annetun päivämäärän sisällä.
 */
function isWithinDays(dateStr, days) {
  var diffDays = daysUntil(dateStr);
  return diffDays >= 0 && diffDays <= days;
}

/**
 * Muotoilee kuukauden ja vuoden suomeksi.
 */
function formatMonthYear(dateStr) {
  var d = parseDate(dateStr);
  var months = ['Tammikuu','Helmikuu','Maaliskuu','Huhtikuu','Toukokuu','Kesäkuu',
                'Heinäkuu','Elokuu','Syyskuu','Lokakuu','Marraskuu','Joulukuu'];
  return months[d.getMonth()] + ' ' + d.getFullYear();
}


// ============================================
// 9. SUODATTIMIEN TYHJENNYS
// ============================================

/**
 * Tyhjentää kaikki suodattimet ja palauttaa oletusnäkymän.
 */
function resetFilters() {
  // Poistetaan kaikki valinnat jQueryllä
  setChecked($('.multi-select-option.checked'), false);
  // Palautetaan oletustekstit
  $.each(multiSelectDefaults, function(id) {
    updateTriggerText(id);
  });
  applyDefaultStatus();
  // Palautetaan järjestys ja haku
  $('#filter-sort').val('date-asc');
  $('#filter-search').val('');
  // Palautetaan segmentti
  setSegment('all');
  applyFilters();
}

/**
 * Vaihtaa sisältösegmentin (kisat/tapahtumat/kaikki).
 */
function setSegment(value) {
  currentSegment = value;
  // Synkronoidaan kaikki segmenttipainikkeet jQueryllä
  $('.segment-btn').each(function() {
    $(this).toggleClass('active', $(this).data('segment') === value);
  });
  // Päivitetään suodatinpaneelin luokat
  var $section = $('#filters-section');
  $section.removeClass('segment-events segment-races');
  if (value === 'events') {
    $section.addClass('segment-events');
    // Tyhjennetään sarja- ja lajisuodattimet tapahtumille
    setChecked($('#filter-series .multi-select-option.checked'), false);
    updateTriggerText('filter-series');
    setChecked($('#filter-discipline .multi-select-option.checked'), false);
    updateTriggerText('filter-discipline');
  } else if (value === 'races') {
    $section.addClass('segment-races');
  }
}


// ============================================
// 10. KARTTANÄKYMÄ (Leaflet)
// ============================================

/**
 * Palauttaa sarjan värikoodin karttamerkeille.
 */
function getSeriesColor(series) {
  if (series === 'Suomi DH Cup') return '#7ec850';
  if (series === 'Finnish Enduro Cup') return '#c8693a';
  if (series === 'Tapahtumat/Muut') return '#9b6fc0';
  if (series === 'Muu') return '#64c8b4';
  return '#4d8fa8';
}

/**
 * Rakentaa popup-sisällön yksittäiselle tapahtumalle kartalla.
 */
function buildEventPopupBlock(event) {
  var seriesClass = getSeriesClass(event.series);
  var html = '<div class="map-popup-event">'
    + '<div class="map-popup-series badge card-series ' + seriesClass + '">' + event.seriesShort + '</div>'
    + '<div class="map-popup-name">' + event.name + '</div>'
    + '<div class="map-popup-date">' + formatDateRange(event.dateStart, event.dateEnd) + '</div>'
    + '<div class="map-popup-actions">';
  if (event.registrationUrl && event.status === 'upcoming') {
    html += '<a class="map-popup-link map-popup-register" href="' + event.registrationUrl + '" target="_blank" rel="noopener">Ilmoittaudu</a>';
  }
  if (event.websiteUrl) {
    html += '<a class="map-popup-link" href="' + event.websiteUrl + '" target="_blank" rel="noopener">Lisätiedot →</a>';
  }
  html += '</div></div>';
  return html;
}

/**
 * Renderöi karttanäkymän Leaflet-kirjastolla.
 * Ryhmittelee tapahtumat sijainnin mukaan.
 */
function renderMap(events) {
  // Alustetaan kartta ensimmäisellä kerralla
  if (!leafletMap) {
    leafletMap = L.map('events-map').setView([64.0, 26.0], 5);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap',
      maxZoom: 18
    }).addTo(leafletMap);
    mapMarkers = L.layerGroup().addTo(leafletMap);
  }

  // Pakotetaan kartan koon päivitys
  setTimeout(function() { leafletMap.invalidateSize(); }, 100);
  mapMarkers.clearLayers();

  // Ryhmitellään tapahtumat sijainnin mukaan
  var groups = {};
  $.each(events, function(i, event) {
    if (!event.lat || !event.lon) return;
    var key = event.lat + ',' + event.lon;
    if (!groups[key]) groups[key] = [];
    groups[key].push(event);
  });

  // Luodaan merkit kartalle
  var bounds = [];
  $.each(groups, function(key, group) {
    var first = group[0];

    // Järjestetään: tulevat ensin, kerätään sarjojen värit
    var sorted = group.slice().sort(function(a, b) {
      var aUp = a.status === 'upcoming' ? 0 : 1;
      var bUp = b.status === 'upcoming' ? 0 : 1;
      if (aUp !== bUp) return aUp - bUp;
      return parseDate(a.dateStart) - parseDate(b.dateStart);
    });
    var seen = {};
    var uniqueColors = [];
    $.each(sorted, function(i, e) {
      if (!seen[e.series]) {
        seen[e.series] = true;
        uniqueColors.push(getSeriesColor(e.series));
      }
    });

    // Luodaan merkki sijainnille
    var marker;
    if (uniqueColors.length === 1) {
      marker = L.circleMarker([first.lat, first.lon], {
        radius: group.length > 1 ? 11 : 9,
        fillColor: uniqueColors[0],
        color: '#0d0f0e',
        weight: 2,
        opacity: 1,
        fillOpacity: first.status === 'past' ? 0.35 : 0.85
      });
    } else {
      // Monivärinen merkki useille sarjoille
      var reversed = uniqueColors.slice().reverse();
      var total = reversed.length;
      var dotsHtml = '';
      $.each(reversed, function(i, c) {
        var z = i + 1;
        dotsHtml += '<span style="display:inline-block;width:16px;height:16px;border-radius:50%;background:' + c + ';border:2px solid #0d0f0e;margin:0 -5px;position:relative;z-index:' + z + '"></span>';
      });
      var dotWidth = 16 + (total - 1) * 6;
      var icon = L.divIcon({
        html: '<div style="display:flex;align-items:center">' + dotsHtml + '</div>',
        className: 'map-multi-marker',
        iconSize: [dotWidth, 18],
        iconAnchor: [dotWidth / 2, 9]
      });
      marker = L.marker([first.lat, first.lon], { icon: icon });
    }

    // Rakennetaan popup-sisältö
    var location = first.location + (first.city ? ' · ' + first.city : '');
    var popupHtml = '<div style="font-family:Outfit,sans-serif;min-width:200px;max-width:280px">'
      + '<div class="map-popup-location" style="margin-bottom:0.5rem;font-weight:600">' + location + '</div>';
    $.each(group, function(i, event) {
      if (i > 0) popupHtml += '<hr style="border:none;border-top:1px solid #ddd;margin:0.4rem 0">';
      popupHtml += buildEventPopupBlock(event);
    });
    popupHtml += '</div>';
    marker.bindPopup(popupHtml, { maxHeight: 300 });

    mapMarkers.addLayer(marker);
    bounds.push([first.lat, first.lon]);
  });

  // Sovitetaan kartan näkymä merkkien mukaan
  if (bounds.length > 0) {
    leafletMap.fitBounds(bounds, { padding: [30, 30], maxZoom: 8 });
  }
}


// ============================================
// 11. TAPAHTUMAKUUNTELIJAT (jQuery .on())
// ============================================

/**
 * Kaikki tapahtumakuuntelijat sidotaan jQueryn $(document).ready()
 * -funktiossa, joka suoritetaan kun DOM on valmis.
 */
$(document).ready(function() {

  // --- Teemanvalitsin: synkronoidaan ikoni jo asetetun teeman kanssa ---
  setTheme(document.documentElement.getAttribute('data-bs-theme') || 'dark');
  $('#theme-toggle').on('click', toggleTheme);

  // Alustetaan Bootstrap-modaalit
  weatherBsModal  = makeModal('weather-modal');
  suggestBsModal  = makeModal('suggest-modal');
  feedbackBsModal = makeModal('feedback-modal');
  calendarBsModal = makeModal('calendar-modal');

  // Piilotetaan kaikki tooltipit kun modaali avautuu (estää mobiili-tooltip-jäämisen)
  $('.modal').on('show.bs.modal', function() {
    $('.tooltip').remove();
  });

  // Alustetaan Bootstrap Toast -ilmoitus
  appToast = new bootstrap.Toast($('#app-toast')[0]);

  // Alustetaan Bootstrap Tooltips kaikille [title]-elementeille
  // Mobiilissa (kosketusnäyttö) ei käytetä tooltippejä — hover ei toimi järkevästi
  if (!('ontouchstart' in window)) {
    $('[title]').each(function() {
      new bootstrap.Tooltip(this, { trigger: 'hover', placement: 'top' });
    });
  }

  // Alustetaan AOS (Animate On Scroll) -kirjasto
  AOS.init({
    duration: 600,       // animaation kesto (ms)
    easing: 'ease-out',  // animaation tyyppi
    once: true,          // animoidaan vain kerran
    offset: 60           // etäisyys näkymän reunasta ennen animaatiota
  });

  if (reducedMotion) $.fx.off = true;

  // --- Hover-hehkuefekti korteille (jQuery mousemove) ---
  // Seuraa hiiren sijaintia ja luo valohehkun kortin pinnalle
  $(document).on('mousemove', '.event-card', function(e) {
    var $card = $(this);
    var rect = $card[0].getBoundingClientRect();
    var x = e.clientX - rect.left;
    var y = e.clientY - rect.top;
    // Asetetaan CSS-muuttujat hiiren sijainnille
    $card.css({
      '--glow-x': x + 'px',
      '--glow-y': y + 'px'
    });
  });
  $(document).on('mouseleave', '.event-card', function() {
    // Poistetaan hehku kun hiiri poistuu kortilta
    $(this).css({ '--glow-x': '-100px', '--glow-y': '-100px' });
  });

  // --- Segmenttipainikkeet (kisat/tapahtumat/kaikki) ---
  $(document).on('click', '.segment-btn', function() {
    setSegment($(this).data('segment'));
    applyFilters();
  });

  // --- Monivalintavalikot: avaus/sulkeminen ---
  $.each(multiSelectDefaults, function(id) {
    var $container = $('#' + id);

    // Trigger-napin klikkaus avaa/sulkee valikon
    $container.find('.multi-select-trigger').on('click', function(e) {
      e.stopPropagation();
      var isOpen = $container.hasClass('open');
      closeMenus();
      if (!isOpen) {
        $container.addClass('open');
        $(this).attr('aria-expanded', 'true');
      }
    });

    // Vaihtoehdot luodaan vasta datan latauduttua, joten kuuntelija delegoidaan
    $container.on('click', '.multi-select-option', function(e) {
      e.stopPropagation(); // pidetään valikko auki
      setChecked($(this), !$(this).hasClass('checked'));
      updateTriggerText(id);
      applyFilters();
    });
  });

  // Suljetaan valikot klikatessa muualle (jQuery-dokumenttikuuntelija)
  $(document).on('click', closeMenus);
  $(document).on('keydown', function(e) {
    if (e.key !== 'Escape') return;
    var $trigger = $('.multi-select.open .multi-select-trigger');
    closeMenus();
    $trigger.trigger('focus');
  });

  // --- Järjestysvalinta ---
  $('#filter-sort').on('change', applyFilters);

  // --- Hakukenttä viiveellä (debounce) ---
  var searchTimeout = null;
  $('#filter-search').on('input', function() {
    clearTimeout(searchTimeout);
    searchTimeout = setTimeout(applyFilters, 300);
  });

  // --- Tyhjennä-nappi ---
  $('#btn-reset-filters').on('click', function() {
    resetFilters();
    showToast('Suodattimet tyhjennetty');
  });

  // --- Tyhjän tilan resetointilinkki ---
  $('#empty-reset-link').on('click', function(e) {
    e.preventDefault();
    resetFilters();
  });

  // --- Logo = koti (tyhjennä suodattimet, oletusnäkymä, scroll ylös) ---
  $('#logo-link').on('click', function(e) {
    if (isArchive) return; // arkistosta logo vie etusivulle
    e.preventDefault();
    resetFilters();
    if (currentView !== 'cards') {
      currentView = 'cards';
      setActiveView();
      renderEvents(filteredEvents);
    }
    // Varmistetaan että suodatinpalkki näkyy (jQuery slideUp voi piilottaa sen)
    var $inner = $('.filters-inner');
    $inner.removeAttr('style');
    $('#filters-section').removeClass('expanded');
    $('#filter-toggle-icon').html('<i class="bi bi-chevron-down"></i>');
    // Animoitu scroll ylös jQueryllä
    $('html, body').animate({ scrollTop: 0 }, 400);
  });

  // --- Näkymän vaihto: kortit, lista tai kartta ---
  setActiveView();
  $.each(['cards', 'list', 'map'], function(i, view) {
    $('#view-' + view).on('click', function() {
      if (currentView === view) return;
      currentView = view;
      setActiveView();
      renderEvents(filteredEvents);
    });
  });

  // --- Mobiili: suodattimien toggle (jQuery slideToggle -animaatio) ---
  $('#filter-toggle').on('click', function() {
    var $section = $('#filters-section');
    var $inner = $section.find('.filters-inner');
    var willExpand = !$section.hasClass('expanded');

    if (willExpand) {
      // Avataan suodattimet sulavalla slideDown-animaatiolla
      $section.addClass('expanded');
      $inner.hide().slideDown(300);
      filterExpandedByUser = true;
      clearTimeout(filterGuardTimer);
      filterGuardTimer = setTimeout(function() { filterExpandedByUser = false; }, 500);
    } else {
      // Suljetaan slideUp-animaatiolla
      $inner.slideUp(250, function() {
        $section.removeClass('expanded');
      });
      filterExpandedByUser = false;
      clearTimeout(filterGuardTimer);
    }
    $(this).attr('aria-expanded', String(willExpand));
    // Vaihdetaan ikonin suunta jQueryllä
    $('#filter-toggle-icon').html(willExpand ? '<i class="bi bi-chevron-up"></i>' : '<i class="bi bi-chevron-down"></i>');
  });

  // --- Mobiili: suodattimien automaattinen sulkeutuminen scrollatessa ---
  $(window).on('scroll', function() {
    if ($(window).width() > 600) return;
    if (filterExpandedByUser) return;
    if ($(window).scrollTop() > 120 && $('#filters-section').hasClass('expanded')) {
      // Suljetaan jQuery slideUp -animaatiolla
      $('#filters-section').find('.filters-inner').slideUp(250, function() {
        $('#filters-section').removeClass('expanded');
      });
      $('#filter-toggle-icon').html('<i class="bi bi-chevron-down"></i>');
    }
  });

  // --- Ikkunan koon muutos: poistetaan jQuery inline-tyylit suodattimilta ---
  // Estää tilanteen jossa mobiilissa slideUp asettaa display:none
  // ja se jää voimaan desktopiin siirryttäessä
  $(window).on('resize', function() {
    if ($(window).width() > 600) {
      $('.filters-inner').removeAttr('style');
    }
  });

  // --- Ehdota tapahtumaa -nappi (avaa Bootstrap-modaalin) ---
  $('[data-open-suggest]').on('click', function() {
    // Nollataan lomake jQueryllä
    $('#suggest-form')[0].reset();
    $('#suggest-form').removeClass('d-none');
    $('#suggest-success').addClass('d-none');
    suggestBsModal.show();
  });

  // --- Palaute-nappi ---
  $('#btn-feedback').on('click', function() {
    $('#feedback-form')[0].reset();
    $('#feedback-form').removeClass('d-none');
    $('#feedback-success').addClass('d-none');
    feedbackBsModal.show();
  });

  // --- Ehdotuslomakkeen lähetys (jQuery AJAX) ---
  $('#suggest-form').on('submit', function(e) {
    e.preventDefault();
    var $form = $(this);
    // Lähetetään lomaketiedot jQuery AJAX -kutsulla
    $.ajax({
      url: '/',
      method: 'POST',
      contentType: 'application/x-www-form-urlencoded',
      data: $form.serialize()
    }).done(function() {
      // Näytetään onnistumisviesti
      $form.addClass('d-none');
      $('#suggest-success').removeClass('d-none');
    }).fail(function() {
      alert('Lähetys epäonnistui. Yritä uudelleen.');
    });
  });

  // --- Palautelomakkeen lähetys (jQuery AJAX) ---
  $('#feedback-form').on('submit', function(e) {
    e.preventDefault();
    var $form = $(this);
    $.ajax({
      url: '/',
      method: 'POST',
      contentType: 'application/x-www-form-urlencoded',
      data: $form.serialize()
    }).done(function() {
      $form.addClass('d-none');
      $('#feedback-success').removeClass('d-none');
    }).fail(function() {
      alert('Lähetys epäonnistui. Yritä uudelleen.');
    });
  });

  // --- Ehdotuslomake: asetetaan loppupäivä automaattisesti alkupäivän mukaan ---
  $('#suggest-date-start').on('change', function() {
    var val = $(this).val();
    var $endInput = $('#suggest-date-end');
    if (val && val.length === 10 && parseInt(val.split('-')[0], 10) >= 2000 && !$endInput.val()) {
      $endInput.val(val);
    }
  });

  // --- Takaisin ylös -nappi (jQuery .fadeIn/.fadeOut + .animate scroll) ---
  var $backToTop = $('#btn-back-to-top');
  // Piilotetaan aluksi jQueryllä (ei d-none, jotta fadeIn/fadeOut toimii)
  $backToTop.removeClass('d-none').hide();
  $(window).on('scroll', function() {
    // Näytetään nappi kun scrollataan yli 400px alas
    if ($(window).scrollTop() > 400) {
      $backToTop.fadeIn(300);
    } else {
      $backToTop.fadeOut(300);
    }
  });
  $backToTop.on('click', function() {
    // Animoitu smooth scroll ylös jQueryn .animate()-metodilla
    $('html, body').animate({ scrollTop: 0 }, 500);
  });

  // --- Kauden tulevat kisat kalenteritiedostona ---
  $('#btn-season-ics').on('click', function() {
    var races = $.grep(allEvents, function(e) { return e.status === 'upcoming' && e.competition !== false; });
    downloadIcs(races, 'gravity-kisat-' + season + '.ics');
    showToast('Kalenteritiedosto ladattu. Avaa se, niin kisat siirtyvät kalenteriisi.');
  });

  // --- Ladataan tapahtumat AJAX-kutsulla ---
  loadEvents();
});
