import { $, make, icons, all, put, remove, putBatch, newId, setting, remember, metres, minutesText, mins } from "./ui.js";
import { areas, categories, loadData, edgePoint, validPoint, coordText, parsePoint, ist, approx } from "./routing.js";

const escape = value => String(value ?? "").replace(/[&<>"']/g, char =>
  ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" })[char]);
const button = (id,label,style = "secondary",icon = "") =>
  '<button type="button" class="'+style+'" id="'+id+'"'+(icon?' data-icon="'+icon+'"':"")+'>'+label+'</button>';
const status = id => '<p id="'+id+'" class="modal-status" role="status"></p>';
const validTime = value => typeof value === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
const validDate = value => typeof value === "string" && /^\d{4}-\d\d-\d\d$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value && value <= ist().slice(0,10);
const interested = ["hospital","clinic","police","bus station","station","supermarket","convenience","street lamp"];
const row = (title, detail, children = "") => '<div class="modal-row"><div><strong>'+escape(title)+'</strong>'+
  (detail?'<small>'+escape(detail)+'</small>':"")+'</div>'+children+'</div>';

export class Tools {
  constructor(api) {
    this.api = api;
    this.dialog = $("modal");
    this.dialog.setAttribute("aria-labelledby","modal-title");
    this.dialog.setAttribute("aria-describedby","modal-caption");
    this.body = $("modal-body");
    this.trip = null;
    this.watch = null;
    this.trail = [];
    this.timer = null;
    this.motionHandler = null;
    this.gpsAllowed = setting("include-position",false);
    this.dialog.addEventListener("close", () => {
      this.clearTemporary();
      this.view = "";
      if (this.returnFocus?.isConnected) this.returnFocus.focus({preventScroll:true});
    });
    this.dialog.addEventListener("click", event => {
      if (event.target === this.dialog) this.dialog.close();
    });
  }

  open(name, data) {
    if (!Object.hasOwn(this.screens,name)) return;
    this.clearTemporary();
    if (!this.dialog.open) this.returnFocus = document.activeElement;
    this.view = name;
    const turn = this.turn = (this.turn || 0) + 1;
    this.screens[name].call(this,data,turn);
    icons(this.body);
    if (!this.dialog.open && this.view) this.dialog.showModal();
  }

  get screens() {
    return {saved:this.saved,save:this.save,trip:this.tripCard,reports:this.reportBook,
      family:this.family,sos:this.sos,ride:this.ride,nearby:this.nearby,landmarks:this.landmarks,
      landmark:this.landmark,sources:this.sources};
  }

  screen(title,caption,html) {
    $("modal-title").textContent = title;
    $("modal-caption").textContent = caption;
    this.body.innerHTML = '<div class="modal-stack">'+html+'</div>';
  }

  bind(id, handler, event = "click") { $(id)?.addEventListener(event,handler); }
  message(id, text) { const target = $(id); if (target) target.textContent = text; }
  current(name, turn) { return this.view === name && this.turn === turn && this.dialog.open; }
  clearTemporary() {
    this.stopMotion();
    clearTimeout(this.rideTimeout);
  }

  landmarks(_, turn) {
    this.screen("Quick landmarks","Choose a landmark as your start or destination.",
      '<label class="sr-only" for="landmark-filter">Search landmarks</label><input id="landmark-filter" class="field" placeholder="Search landmarks" type="search"><div class="modal-list" id="landmark-list"></div>');
    const render = () => {
      if (this.turn !== turn) return;
      const query = $("landmark-filter").value.trim().toLowerCase();
      const entries = this.api.getLandmarks().filter(place => place.name.toLowerCase().includes(query));
      $("landmark-list").replaceChildren(...entries.map(place => {
        const pick = make("button",null,{class:"modal-row landmark-row",type:"button"});
        pick.append(make("strong",place.name),make("small",place.kind+(place.network === "state" ? " · Tamil Nadu map" : "")));
        pick.addEventListener("click",() => this.open("landmark",place));
        return pick;
      }));
      if (!entries.length) $("landmark-list").append(make("p","No matching landmarks.",{class:"modal-hint"}));
    };
    this.bind("landmark-filter",render,"input");
    render();
  }

  landmark(place) {
    this.screen(place.name,place.kind + " · " + coordText(place.point),
      '<div class="inline">'+button("landmark-start","Set as start","secondary","locate")+
      button("landmark-end","Set as destination","primary","pin")+'</div>');
    this.bind("landmark-start",() => pick("start"));
    this.bind("landmark-end",() => pick("end"));
    const pick = type => {
      this.dialog.close();
      this.api.selectPlace(place,type);
    };
  }

  save() {
    const { route, endpoints, mode, area } = this.api.state();
    if (!route) return;
    this.screen("Save this walk","Keep a copy on this device for later, including offline.",
      '<form id="save-form" class="modal-form"><label>Walk name<input class="field" id="walk-name" maxlength="80" required value="'+
      escape((endpoints.start.name+" to "+endpoints.end.name).slice(0,80))+'"></label>'+
      '<button class="primary" type="submit" data-icon="bookmark">Save to this device</button></form>'+status("save-status"));
    this.bind("save-form",async event => {
      event.preventDefault();
      const name = $("walk-name").value.trim();
      if (!name) {this.message("save-status","Enter a name for this walk.");return;}
      try {
        const {line, spans, metres, seconds} = route;
        await put("walks",{id:newId(),name,mode,area,start:endpoints.start,end:endpoints.end,
          route:{line,spans,metres,seconds},created:Date.now()});
        this.api.show("Saved " + name);
        this.dialog.close();
        this.api.sound();
      } catch {
        this.message("save-status","Browser storage is unavailable. This walk could not be saved.");
      }
    },"submit");
  }

  async saved(_, turn) {
    this.screen("Saved walks","Your saved paths are stored in this browser.",
      '<div id="saved-list" class="modal-list"></div>'+status("saved-status"));
    try {
      const items = (await all("walks")).sort((a,b) => b.created - a.created);
      if (!this.current("saved",turn)) return;
      $("saved-list").innerHTML = items.length ? items.map((walk,i) => row(walk.name,
        metres(walk.route.metres)+" · "+minutesText(walk.route.seconds),
        '<div class="inline">'+button("load-saved-"+i,"Open","secondary")+button("delete-saved-"+i,"Delete","danger")+'</div>')).join("") :
        '<p class="modal-hint">Your saved walks will appear here.</p>';
      items.forEach((walk,i) => {
        this.bind("load-saved-"+i,() => { this.dialog.close(); this.api.receiveSaved(walk); });
        this.bind("delete-saved-"+i,async () => {
          try {await remove("walks",walk.id);if (this.current("saved",turn)) this.open("saved");}
          catch {this.message("saved-status","This saved walk could not be deleted.");}
        });
      });
    } catch {this.message("saved-status","Saved walks could not be read on this device.");}
  }

  reportBook(pin,turn) {
    const { route, area, mode, lens, reports } = this.api.state();
    const place = Array.isArray(pin) ? pin : route?.line[Math.floor(route.line.length / 2)] || null;
    const now = ist();
    const selected = key => lens.mode === key ? " selected" : "";
    const options = Object.entries(categories).map(([key,[title]]) => '<option value="'+key+'">'+title+'</option>').join("");
    this.screen("Street reports","Add an observation on this device or exchange a report bundle.",
      '<form class="modal-form" id="report-form"><label>Observation<select class="field" id="report-kind">'+options+'</select></label>'+
      '<div class="twin"><label>Date (IST)<input class="field" id="report-date" type="date" required max="'+now.slice(0,10)+'" value="'+now.slice(0,10)+'"></label>'+
      '<label>Time (IST)<input class="field" id="report-time" type="time" required value="'+now.slice(11,16)+'"></label></div>'+
      '<label>Report location<input class="field" id="report-point" inputmode="text" placeholder="Latitude, longitude" required value="'+escape(place ? coordText(place) : "")+'"></label>'+
      '<div class="inline">'+button("report-pin","Pin on map","secondary","pin")+
      '<button class="primary" type="submit" data-icon="flag">Save observation</button></div></form>'+
      '<hr class="divider"><label class="input-label" for="report-lens">Reports shown on routes</label>'+
      '<select class="field" id="report-lens"><option value="all"'+selected("all")+'>All times</option><option value="day"'+selected("day")+'>Day · 06:00–18:00</option><option value="night"'+selected("night")+'>Night · 18:00–06:00</option><option value="custom"'+selected("custom")+'>Custom time window</option></select>'+
      '<div class="twin modal-form" id="report-window"'+(lens.mode==="custom"?"":" hidden")+'><label>From (IST)<input class="field" id="lens-start" type="time" value="'+escape(lens.begin)+'"></label><label>To (IST)<input class="field" id="lens-end" type="time" value="'+escape(lens.end)+'"></label></div>'+
      '<p class="modal-hint">Routes use observations from the past 14 days. Exports include observation locations and times.</p>'+
      '<div class="inline">'+button("import-button","Import JSON","secondary","plus")+button("export-button","Export JSON","secondary","download")+
      '<input type="file" id="import-reports" accept=".json,application/json" hidden></div>'+
      '<p class="modal-hint" id="report-count">'+reports.length+' stored on this device.</p>'+status("report-status"));
    this.bind("report-form",async event => {
      event.preventDefault();
      const point = parsePoint($("report-point").value);
      const at = $("report-time").value;
      const date = $("report-date").value;
      if (!point || !validTime(at) || !validDate(date)) { this.message("report-status","Enter a valid Tamil Nadu coordinate, date and time."); return; }
      const report = {id:newId(),kind:$("report-kind").value,point,date,at,area:mode==="local"?area:undefined};
      try {
        await put("reports",report);
        await this.api.refreshReports();
        if (!this.current("reports",turn)) return;
        this.message("report-status","Observation saved. It will appear on matching routes.");
        this.message("report-count",this.api.state().reports.length+" stored on this device.");
        this.api.sound();
      } catch {this.message("report-status","This observation could not be saved in browser storage.");}
    },"submit");
    this.bind("report-pin",() => { this.dialog.close();this.api.reportPin(); });
    const changeLens = () => {
      const mode = $("report-lens").value;
      const begin = $("lens-start").value;
      const end = $("lens-end").value;
      $("report-window").hidden = mode !== "custom";
      if (validTime(begin) && validTime(end)) this.api.setLens({mode,begin,end});
    };
    for (const id of ["report-lens","lens-start","lens-end"]) this.bind(id,changeLens,"change");
    this.bind("import-button",() => $("import-reports").click());
    this.bind("export-button",() => {
      const current = this.api.state().reports;
      const file = new Blob([JSON.stringify({schema:"safelink-reports-v2",reports:current},null,2)],{type:"application/json"});
      const url = URL.createObjectURL(file);
      const link = make("a",null,{href:url,download:"SafeLink_Report_Bundle.json"});
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url),3000);
      this.message("report-status",current.length + " observations exported.");
    });
    this.bind("import-reports",async event => {
      const file = event.target.files[0];
      event.target.value = "";
      if (!file) return;
      this.message("report-status","Reading report bundle…");
      try {
        if (file.size > 1024 * 1024) throw Error("Choose a JSON bundle under 1 MB.");
        const packet = JSON.parse(await file.text());
        const imported = await readBundle(packet);
        if (!imported.length && packet.reports.length) throw Error("No valid observations were found in this bundle.");
        const unique = [...new Map(imported.map(item => [item.id,item])).values()];
        const stored = new Set(this.api.state().reports.map(item => item.id));
        const fresh = unique.filter(item => !stored.has(item.id));
        if (fresh.length) await putBatch("reports",fresh);
        await this.api.refreshReports();
        if (!this.current("reports",turn)) return;
        this.message("report-status",fresh.length+" new observations imported. "+(unique.length-fresh.length)+" already stored.");
        this.message("report-count",this.api.state().reports.length+" stored on this device.");
      } catch (error) {
        if (this.current("reports",turn)) this.message("report-status",error instanceof SyntaxError ? "Choose a valid SafeLink report JSON export." : error.message || "The report file could not be imported.");
      }
    },"change");
  }

  tripCard() {
    const { route, endpoints } = this.api.state();
    if (!this.trip && !route) return;
    const active = this.trip;
    const source = active || {route,start:endpoints.start,end:endpoints.end};
    this.screen("Trip card","Track your walk and set a check-in time.",
      '<div class="trip-summary"><p>'+escape(source.start.name)+' to '+escape(source.end.name)+'</p><div class="trip-number">'+
      metres(source.route.metres)+'</div><p>Walking estimate '+minutesText(source.route.seconds)+'</p></div>'+
      '<div id="trip-arrival" class="modal-stack">'+
      '<div class="modal-form" id="trip-start-controls"'+(active?" hidden":"")+'>'+
      '<label>Arrival timer (minutes)<input class="field" id="trip-minutes" type="number" min="1" max="1440" value="'+
      Math.min(1440,mins(source.route.seconds))+'"></label>'+button("trip-begin","Start arrival timer","primary","clock")+'</div>'+
      '<div class="trip-summary" id="trip-active"'+(active?"":" hidden")+'><p id="trip-eta"></p><div class="trip-number" id="trip-count"></div>'+
      '<div class="inline">'+button("trip-arrived","Mark arrived","primary")+button("trip-cancel","End timer","secondary")+'</div></div></div>'+
      '<div class="inline">'+button("gps-toggle",this.watch === null?"Start GPS":"Stop GPS","secondary","locate")+
      button("trip-share","Share trip card","secondary","users")+button("trip-copy","Copy trip card","secondary")+'</div>'+
      '<p class="modal-hint">Keep this page open for GPS updates and timer alerts. Use Share to choose who gets your trip card.</p>'+
      '<label for="trip-text" class="sr-only">Trip card text</label><textarea class="field" id="trip-text" rows="4" readonly hidden></textarea>'+
      status("trip-status"));
    this.bind("trip-begin",() => {
      const input = $("trip-minutes");
      const n = Number(input.value);
      if (!Number.isInteger(n) || n < 1 || n > 1440) {
        this.message("trip-status","Enter a whole number from 1 to 1,440 minutes.");return;
      }
      this.trip = {...source,ends:Date.now()+n*60000,alerted:false,arrived:false};
      clearInterval(this.timer);
      this.timer = setInterval(() => this.updateTimer(),1000);
      this.open("trip");
      this.api.sound();
    });
    this.bind("trip-arrived",() => {
      if (!this.trip || this.trip.arrived) return;
      this.trip.arrived = true;
      clearInterval(this.timer);
      this.stopGps(true);
      this.updateTimer();
      this.message("trip-status","Arrival marked. Share your trip card to send a check-in.");
      this.api.show("Marked arrived.");
      this.api.sound();
    });
    this.bind("trip-cancel",() => {
      this.trip = null;
      clearInterval(this.timer);
      this.stopGps(true);
      if (this.api.state().route) this.open("trip");
      else this.dialog.close();
      this.api.setLens(this.api.state().lens);
    });
    this.bind("gps-toggle",() => this.watch === null ? this.startGps() : this.stopGps());
    this.bind("trip-share",() => this.share(this.tripText(source),"trip-status","trip-text"));
    this.bind("trip-copy",() => this.copy(this.tripText(source),"trip-status","trip-text"));
    this.updateTimer();
    if (this.trail.length) this.message("trip-status","GPS trail has "+this.trail.length+" location points.");
  }

  eta(ends) {
    return new Intl.DateTimeFormat("en-IN",{hour:"numeric",minute:"2-digit",timeZone:"Asia/Kolkata"}).format(ends)+" IST";
  }

  updateTimer() {
    if (!this.trip) return;
    const trip = this.trip;
    const left = Math.max(0,Math.ceil((trip.ends-Date.now())/1000));
    if (left === 0 && !trip.alerted && !trip.arrived) {
      trip.alerted = true;
      clearInterval(this.timer);
      this.api.sound("alert");
      this.api.show("Arrival timer ended. Check in when you arrive.");
    }
    if (this.view !== "trip" || !$("trip-count")) return;
    $("trip-eta").textContent = "Expected arrival " + this.eta(trip.ends);
    $("trip-count").textContent = trip.arrived ? "Arrived" : left === 0 ? "Check in due" :
      Math.floor(left/60) + ":" + String(left%60).padStart(2,"0");
    $("trip-count").classList.toggle("timer-alert",left === 0 && !trip.arrived);
    $("trip-arrived").disabled = trip.arrived;
  }

  startGps() {
    if (!navigator.geolocation) { this.message("trip-status","GPS is unavailable in this browser.");return; }
    this.trail = [];
    this.api.setGps(this.trail);
    this.message("trip-status","Waiting for location permission and a GPS fix…");
    this.watch = navigator.geolocation.watchPosition(({coords}) => {
      const p = [coords.longitude,coords.latitude];
      if (!this.trail.length || approx(this.trail.at(-1),p) > 3) {
        this.trail = [...this.trail,p].slice(-180);
        this.api.setGps(this.trail);
      }
      this.message("trip-status","GPS active · ±"+Math.round(coords.accuracy)+" m accuracy");
    },error => {
      if (error.code === 1) this.stopGps(true);
      this.message("trip-status",error.code === 1 ? "Location access was declined. Enable it in browser settings to track your walk." :
        "Waiting for a GPS fix. Try outdoors or near a window.");
    },{enableHighAccuracy:true,timeout:14000,maximumAge:2500});
    if ($("gps-toggle")) $("gps-toggle").textContent = "Stop GPS";
  }

  stopGps(quiet) {
    if (this.watch !== null) navigator.geolocation.clearWatch(this.watch);
    this.watch = null;
    if ($("gps-toggle")) {
      $("gps-toggle").textContent = "Start GPS";
      if (!quiet) this.message("trip-status","GPS stopped. The trail stays on the map for this session.");
    }
  }

  tripText(source) {
    const eta = this.trip ? this.trip.ends : Date.now()+source.route.seconds*1000;
    const label = this.trip?.arrived ? "I have arrived." : "Expected arrival "+this.eta(eta)+".";
    const lines = ["SafeLink Night City trip card",source.start.name+" to "+source.end.name,
      metres(source.route.metres)+" · "+minutesText(source.route.seconds)+" walk",label];
    if (this.gpsAllowed && this.trail.length) {
      const p = this.trail.at(-1);
      lines.push("Last GPS fix: https://www.openstreetmap.org/?mlat="+p[1].toFixed(5)+"&mlon="+p[0].toFixed(5));
    }
    return lines.join("\n");
  }

  async share(text, feedback, field) {
    if (!navigator.share) {await this.copy(text,feedback,field);return;}
    try { await navigator.share({title:"SafeLink check-in",text}); }
    catch (error) { if (error.name !== "AbortError") await this.copy(text,feedback,field); }
  }

  async copy(text, feedback, field) {
    try {
      await navigator.clipboard.writeText(text);
      this.message(feedback,"Copied to clipboard.");
    } catch {
      const target = $(field);
      if (!target) return;
      target.value = text;
      target.hidden = false;
      target.select();
      target.focus();
      this.message(feedback,"Select and copy this text to share it.");
    }
  }

  async family(_,turn) {
    this.screen("Family controls","Store trusted contacts and decide whether to include your last GPS fix in shared check-ins.",
      '<form class="modal-form" id="family-form"><div class="twin"><label>Name<input class="field" id="contact-name" maxlength="48" required></label>'+
      '<label>Phone number<input class="field" id="contact-phone" type="tel" maxlength="24" placeholder="+91…" required></label></div>'+
      '<button class="primary" type="submit" data-icon="users">Add trusted contact</button></form>'+
      '<div id="family-contacts" class="modal-list"></div>'+
      '<label class="switch"><input id="share-position" type="checkbox"'+(this.gpsAllowed?" checked":"")+'> Include my last GPS fix when I share a trip card</label>'+
      '<div class="inline">'+button("family-copy","Copy check-in","secondary")+button("family-share","Share check-in","secondary","phone")+'</div>'+
      '<label for="check-in" class="sr-only">Check-in text</label><textarea class="field" id="check-in" rows="4" readonly hidden></textarea>'+
      status("family-status"));
    this.bind("share-position",event => {
      this.gpsAllowed = event.target.checked;
      remember("include-position",this.gpsAllowed);
    },"change");
    this.bind("family-form",async event => {
      event.preventDefault();
      const name = $("contact-name").value.trim();
      const phone = $("contact-phone").value.replace(/[\s()-]/g,"");
      if (!name || !/^\+?\d{7,15}$/.test(phone)) {this.message("family-status","Enter a name and a valid phone number.");return;}
      try {
        await put("contacts",{id:newId(),name,phone});
        if (this.current("family",turn)) this.open("family");
      } catch {this.message("family-status","The contact could not be saved in this browser.");}
    },"submit");
    const checkin = () => {
      const {route,endpoints} = this.api.state();
      if (this.trip || route) return this.tripText(this.trip || {route,start:endpoints.start,end:endpoints.end});
      const lines = ["Checking in from SafeLink Night City."];
      if (this.gpsAllowed && this.trail.length) lines.push("Last GPS fix: "+coordText(this.trail.at(-1)));
      return lines.join("\n");
    };
    this.bind("family-copy",() => this.copy(checkin(),"family-status","check-in"));
    this.bind("family-share",() => this.share(checkin(),"family-status","check-in"));
    try {
      const contacts = await all("contacts");
      if (!this.current("family",turn)) return;
      $("family-contacts").innerHTML = contacts.map((contact,i) => row(contact.name,contact.phone,
        '<div class="inline"><a class="secondary" href="tel:'+escape(contact.phone)+'">Call</a>'+
        '<a class="secondary" id="sms-'+i+'" href="sms:'+escape(contact.phone)+'">SMS</a>'+
        button("remove-contact-"+i,"Remove","danger")+'</div>')).join("") ||
        '<p class="modal-hint">Add a contact to open their number in your phone or messages app.</p>';
      contacts.forEach((contact,i) => {
        this.bind("sms-"+i,() => {
          const separator = /iPhone|iPad|iPod/.test(navigator.userAgent) ? "&" : "?";
          $("sms-"+i).href = "sms:" + contact.phone + separator + "body=" + encodeURIComponent(checkin());
        });
        this.bind("remove-contact-"+i,async () => {
          try {await remove("contacts",contact.id); if (this.current("family",turn)) this.open("family");}
          catch {this.message("family-status","The contact could not be removed.");}
        });
      });
    } catch {this.message("family-status","Contacts could not be loaded.");}
  }

  ride() {
    this.screen("Simulated ride call","Practice handling an incoming call on this device.",
      '<div class="call-screen"><span class="tile-icon apricot" data-icon="phone"></span><h3 id="ride-title">Ride pickup</h3>'+
      '<p class="modal-hint" id="ride-state">Choose when the simulation rings.</p>'+
      '<div class="inline" id="ride-setup">'+button("ride-now","Ring now","primary")+button("ride-later","Ring in 5 seconds")+'</div>'+
      '<div class="inline" id="ride-actions" hidden>'+button("ride-answer","Answer","primary")+button("ride-end","End call","danger")+'</div></div>'+
      '<p class="modal-hint">The simulation stays here, and no vehicle is booked.</p>');
    const ring = () => {
      $("ride-setup").hidden = true;
      $("ride-actions").hidden = false;
      $("ride-answer").hidden = false;
      this.message("ride-state","Incoming call · simulation");
      this.api.sound("call");
      $("ride-answer").focus();
    };
    this.bind("ride-now",ring);
    this.bind("ride-later",() => {
      $("ride-setup").hidden = true;
      this.message("ride-state","Ringing in 5 seconds…");
      this.rideTimeout = setTimeout(ring,5000);
    });
    this.bind("ride-answer",() => {
      $("ride-answer").hidden = true;
      this.message("ride-state","Connected · simulated pickup call");
      $("ride-end").focus();
    });
    this.bind("ride-end",() => {
      $("ride-actions").hidden = true;
      $("ride-setup").hidden = false;
      this.message("ride-state","Simulation ended.");
      $("ride-now").focus();
    });
  }

  sos(_,turn) {
    this.screen("SOS shake drill","Practice the alert on this phone. The drill never places a call.",
      '<div class="inline">'+button("sos-arm","Arm shake drill","primary","activity")+
      button("sos-test","Test alert on screen","secondary","shield")+'</div>'+
      '<div class="trip-summary"><p id="sos-status" role="status">Disarmed</p></div>'+
      '<p class="modal-hint">Shake twice within a second with the drill open. A supported motion sensor and browser permission are required.</p>'+
      '<a class="secondary" id="real-emergency" href="tel:112" data-icon="phone">Call 112 in a real emergency</a>');
    this.bind("sos-test",() => this.triggerDrill());
    this.bind("sos-arm",async () => {
      if (this.motionHandler) {
        this.stopMotion();
        this.message("sos-status","Disarmed");
        return;
      }
      const Motion = window.DeviceMotionEvent;
      if (!Motion) {this.message("sos-status","Motion sensors are unavailable. Use the on-screen test.");return;}
      try {
        if (typeof Motion.requestPermission === "function" && await Motion.requestPermission() !== "granted") {
          this.message("sos-status","Motion permission was declined. Use the on-screen test.");return;
        }
      } catch {
        this.message("sos-status","Motion permission could not be obtained. Use the on-screen test.");return;
      }
      if (!this.current("sos",turn)) return;
      let lastSpike = 0;
      let first = 0;
      this.motionHandler = event => {
        const a = event.acceleration;
        const g = event.accelerationIncludingGravity;
        const strength = a?.x != null ? Math.hypot(a.x,a.y,a.z) : g?.x != null ? Math.abs(Math.hypot(g.x,g.y,g.z)-9.81) : 0;
        const now = performance.now();
        if (strength < 15 || now-lastSpike < 170) return;
        lastSpike = now;
        if (first && now-first < 1050) this.triggerDrill();
        else first = now;
      };
      window.addEventListener("devicemotion",this.motionHandler);
      $("sos-arm").textContent = "Disarm";
      this.message("sos-status","Armed · waiting for a shake");
    });
  }

  triggerDrill() {
    this.stopMotion();
    this.message("sos-status","Drill triggered · alert displayed");
    this.api.sound("alert");
    if (navigator.vibrate) navigator.vibrate([100,65,140]);
  }

  stopMotion() {
    if (this.motionHandler) window.removeEventListener("devicemotion",this.motionHandler);
    this.motionHandler = null;
    if ($("sos-arm")) $("sos-arm").textContent = "Arm shake drill";
  }

  nearby(_,turn) {
    this.screen("Nearby places","Search open map data and weather around the map centre.",
      '<div class="inline">'+button("nearby-load","Find nearby places","primary","locate")+
      button("nearby-clear","Clear map markers","secondary")+'</div>'+
      '<p class="modal-hint">Includes hospitals, police, public transport, shops and mapped lamps within 3 km. Check opening hours and conditions yourself.</p>'+
      status("nearby-status")+'<div id="nearby-list" class="modal-list"></div>');
    this.bind("nearby-clear",() => {
      this.api.clearNearby();
      $("nearby-list").replaceChildren();
      this.message("nearby-status","Map markers cleared.");
    });
    this.bind("nearby-load",async () => {
      $("nearby-load").disabled = true;
      this.message("nearby-status","Checking open map data and weather…");
      try {
        const data = await this.api.loadNearby(this.api.getCenter());
        if (!this.current("nearby",turn)) return;
        const shown = [];
        for (const kind of interested) {
          const found = data.list.filter(item => item.kind === kind);
          if (found.length) shown.push(row(kind.charAt(0).toUpperCase()+kind.slice(1),found.slice(0,2).map(item => item.name).join(" · "),
            '<span>'+found.length+'</span>'));
        }
        if (data.weather) {
          const w = data.weather;
          shown.unshift(row("Open-Meteo weather",w.temperature_2m+" °C · "+w.precipitation+" mm precipitation · "+w.wind_speed_10m+" km/h wind"));
        }
        $("nearby-list").innerHTML = shown.join("");
        this.message("nearby-status",data.placesReady ? data.list.length+" mapped places shown." : "Nearby map data could not be loaded.");
      } catch(error) {
        if (this.current("nearby",turn)) this.message("nearby-status",error.message);
      } finally {
        if (this.current("nearby",turn)) $("nearby-load").disabled = false;
      }
    });
  }

  sources(_,turn) {
    const {offlineReady,offlineError} = this.api.state();
    this.screen("Map, data & offline access","Take the bundled Trichy areas with you after one connected visit.",
      '<div class="trip-summary"><p id="offline-state">'+escape(offlineReady ? "Offline maps are ready on this device." :
      offlineError || "Offline maps are being prepared.")+'</p></div>'+
      '<div class="inline">'+button("offline-retry","Prepare offline maps","secondary","download")+'</div>'+
      '<ul class="modal-sources"><li>Trichy street geometry and place data from <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors (ODbL)</a>. Bundled map snapshots from 24–25 November 2026.</li>'+
      '<li>State and district boundaries from <a href="https://www.geoboundaries.org/" target="_blank" rel="noopener">geoBoundaries</a>, DataMeet India, Election Commission of India, Pathways Data and Local Government Directory. CC BY 2.5 India / ODbL.</li>'+
      '<li>Live walking routes from <a href="https://routing.openstreetmap.de/about.html" target="_blank" rel="noopener">FOSSGIS / OSRM</a>. Online maps use MapLibre, <a href="https://openfreemap.org/" target="_blank" rel="noopener">OpenFreeMap</a>, and Esri imagery and reference labels.</li>'+
      '<li>Nearby places from Overpass, weather from Open-Meteo. Internet is needed for statewide directions, live map layers, nearby results and weather.</li>'+
      '<li>Walks, reports and contacts stay in this browser until you share or export them. Online map and routing services receive the coordinates needed to return their results.</li></ul>');
    this.bind("offline-retry",async () => {
      $("offline-retry").disabled = true;
      this.message("offline-state","Preparing the offline map bundle…");
      const ready = await this.api.offlineSetup(true);
      if (!this.current("sources",turn)) return;
      $("offline-retry").disabled = false;
      this.message("offline-state",ready ? "Offline maps are ready on this device." : this.api.state().offlineError);
    });
  }
}

async function readBundle(packet) {
  if (!packet || !Array.isArray(packet.reports) || packet.reports.length > 1000) throw Error("Choose a SafeLink bundle with up to 1,000 observations.");
  if (packet.schema === "safelink-reports-v2") {
    return packet.reports.filter(report => report && typeof report.id === "string" && /^[\w.:-]{1,144}$/.test(report.id) &&
      Object.hasOwn(categories,report.kind) && validPoint(report.point) && validDate(report.date) &&
      (validTime(report.at) || (!report.at && ["day","night"].includes(report.band))))
      .map(report => ({
        id:report.id, kind:report.kind, point:report.point, date:report.date, at:report.at, band:report.band,
        area:Object.hasOwn(areas,report.area) ? report.area : undefined,
        edge:typeof report.edge === "string" && /^[\d.]{1,48}$/.test(report.edge) ? report.edge : undefined
      }));
  }
  if (packet.schema !== "safelink-reports-v1" || typeof packet.map !== "string") throw Error("Choose a SafeLink report JSON export.");
  const key = packet.map.split("/")[1] || "central";
  if (!Object.hasOwn(areas,key)) throw Error("The original offline area could not be identified.");
  const dataset = await loadData(key);
  if (packet.map !== dataset.snapshot) throw Error("This report bundle uses a different offline map version.");
  return packet.reports.flatMap(report => {
    if (!report || !Object.hasOwn(categories,report.kind) || !validDate(report.date) ||
      !["day","night"].includes(report.band) || !/^[\w-]{8,48}$/.test(report.bundle) ||
      typeof report.edge !== "string" || !/^[\d.]{1,48}$/.test(report.edge)) return [];
    const point = edgePoint(dataset,report.edge);
    return point ? [{id:[key,report.bundle,report.edge,report.band].join(":"),kind:report.kind,point,
      date:report.date,at:validTime(report.at)?report.at:undefined,band:report.band,area:key,edge:report.edge}] : [];
  });
}
