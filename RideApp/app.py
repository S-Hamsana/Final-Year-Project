from flask import Flask, render_template, request, jsonify
import sqlite3
from datetime import datetime
import math

app = Flask(__name__, template_folder="templates", static_folder="static")
DB_PATH = "ridesync.db"


def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    return conn


def init_db():
    conn = get_db()
    cur = conn.cursor()

    cur.execute("""
    CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        age INTEGER NOT NULL,
        gender TEXT CHECK(gender IN ('male','female','other')) NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    """)

    cur.execute("""
    CREATE TABLE IF NOT EXISTS locations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        lat REAL NOT NULL,
        lng REAL NOT NULL
    );
    """)

    cur.execute("SELECT COUNT(*) AS c FROM locations;")
    if cur.fetchone()["c"] == 0:
        tamil_nadu = [
            ("Chennai", 13.0827, 80.2707),
            ("Coimbatore", 11.0168, 76.9558),
            ("Madurai", 9.9252, 78.1198),
            ("Tiruchirappalli", 10.7905, 78.7047),
            ("Salem", 11.6643, 78.1460),
            ("Erode", 11.3410, 77.7172),
            ("Tiruppur", 11.1085, 77.3411),
            ("Vellore", 12.9165, 79.1325),
            ("Tirunelveli", 8.7139, 77.7567),
            ("Thoothukudi", 8.7642, 78.1348),
            ("Thanjavur", 10.7870, 79.1378),
            ("Nagercoil", 8.1833, 77.4119),
        ]
        cur.executemany("INSERT INTO locations (name, lat, lng) VALUES (?,?,?)", tamil_nadu)

    cur.execute("""
    CREATE TABLE IF NOT EXISTS rides (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        ride_type TEXT CHECK(ride_type IN ('solo','shared')) NOT NULL,
        pickup_location_id INTEGER NOT NULL,
        dropoff_location_id INTEGER NOT NULL,
        ride_date TEXT NOT NULL,
        ride_time TEXT NOT NULL,
        passengers INTEGER DEFAULT 1,
        buddy_pref TEXT CHECK(buddy_pref IN ('any','male','female','same-age','none')) DEFAULT 'any',
        status TEXT CHECK(status IN ('waiting','matched','confirmed','completed','cancelled')) DEFAULT 'waiting',
        expires_at DATETIME,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(user_id) REFERENCES users(id),
        FOREIGN KEY(pickup_location_id) REFERENCES locations(id),
        FOREIGN KEY(dropoff_location_id) REFERENCES locations(id)
    );
    """)

    cur.execute("""
    CREATE TABLE IF NOT EXISTS matches (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ride1_id INTEGER NOT NULL,
        ride2_id INTEGER NOT NULL,
        status TEXT CHECK(status IN ('waiting_confirmation','confirmed','cancelled')) DEFAULT 'waiting_confirmation',
        total_fare REAL,
        share_per_user REAL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(ride1_id) REFERENCES rides(id),
        FOREIGN KEY(ride2_id) REFERENCES rides(id)
    );
    """)

    cur.execute("""
    CREATE TABLE IF NOT EXISTS match_acceptances (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        match_id INTEGER NOT NULL,
        user_id INTEGER NOT NULL,
        accepted INTEGER CHECK(accepted IN (0,1)),
        decided_at DATETIME,
        FOREIGN KEY(match_id) REFERENCES matches(id),
        FOREIGN KEY(user_id) REFERENCES users(id)
    );
    """)

    cur.execute("""
    CREATE TABLE IF NOT EXISTS ratings (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ride_id INTEGER NOT NULL,
        rater_id INTEGER NOT NULL,
        rating INTEGER CHECK(rating BETWEEN 1 AND 5) NOT NULL,
        comment TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(ride_id) REFERENCES rides(id),
        FOREIGN KEY(rater_id) REFERENCES users(id)
    );
    """)

    conn.commit()
    conn.close()


def haversine(lat1, lon1, lat2, lon2):
    R = 6371
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp/2)**2 + math.cos(p1)*math.cos(p2)*math.sin(dl/2)**2
    c = 2 * math.atan2(math.sqrt(a), math.sqrt(1-a))
    return R * c


def buddies_compatible(a, pref_a, b, pref_b):
    def ok(pref, me, other):
        if pref in ("any", "none"):
            return True
        if pref == "male":
            return other["gender"] == "male"
        if pref == "female":
            return other["gender"] == "female"
        if pref == "same-age":
            return abs(me["age"] - other["age"]) <= 3
        return True
    return ok(pref_a, a, b) and ok(pref_b, b, a)


def find_shared_match(new_ride_id):
    """
    Match rules:
    - same dropoff_location_id
    - same ride_date
    - time within ±30 minutes
    - pickup distance <= 5 km (lat/lng)
    - buddy_pref must satisfy both users
    - MUST NOT match same user to itself
    """
    conn = get_db()
    cur = conn.cursor()

    cur.execute("""
    SELECT r.*, u.gender AS ug, u.age AS ua, u.name AS uname,
           lp.lat AS plat, lp.lng AS plng
    FROM rides r
    JOIN users u ON r.user_id = u.id
    JOIN locations lp ON r.pickup_location_id = lp.id
    WHERE r.id = ?
    """, (new_ride_id,))
    nr = cur.fetchone()
    if not nr:
        conn.close()
        return None

    new_user = {"gender": nr["ug"], "age": nr["ua"]}
    new_dt = datetime.strptime(f"{nr['ride_date']} {nr['ride_time']}", "%Y-%m-%d %H:%M")

    cur.execute("""
    SELECT r.*, u.gender AS ug, u.age AS ua, u.name AS uname,
           lp.lat AS plat, lp.lng AS plng
    FROM rides r
    JOIN users u ON r.user_id = u.id
    JOIN locations lp ON r.pickup_location_id = lp.id
    WHERE r.ride_type='shared'
      AND r.status='waiting'
      AND r.dropoff_location_id = ?
      AND r.ride_date = ?
      AND r.id != ?
      AND r.user_id != ?
      AND (r.expires_at IS NULL OR r.expires_at > datetime('now'))
    """, (nr["dropoff_location_id"], nr["ride_date"], new_ride_id, nr["user_id"]))

    candidates = cur.fetchall()
    best = None
    best_dist = 999999.0

    for c in candidates:
        cand_dt = datetime.strptime(f"{c['ride_date']} {c['ride_time']}", "%Y-%m-%d %H:%M")
        if abs((cand_dt - new_dt).total_seconds()) > 30 * 60:
            continue

        dist = haversine(nr["plat"], nr["plng"], c["plat"], c["plng"])
        if dist > 5.0:
            continue

        cand_user = {"gender": c["ug"], "age": c["ua"]}
        if not buddies_compatible(new_user, nr["buddy_pref"], cand_user, c["buddy_pref"]):
            continue

        if dist < best_dist:
            best = c
            best_dist = dist

    if not best:
        conn.close()
        return None

    total_fare = 300.0
    share = total_fare / 2

    cur.execute("""
    INSERT INTO matches (ride1_id, ride2_id, status, total_fare, share_per_user)
    VALUES (?, ?, 'waiting_confirmation', ?, ?)
    """, (new_ride_id, best["id"], total_fare, share))
    match_id = cur.lastrowid

    cur.execute("UPDATE rides SET status='matched' WHERE id IN (?,?)", (new_ride_id, best["id"]))

    # acceptance rows with accepted=NULL initially
    cur.execute("INSERT INTO match_acceptances (match_id, user_id) VALUES (?,?)", (match_id, nr["user_id"]))
    cur.execute("INSERT INTO match_acceptances (match_id, user_id) VALUES (?,?)", (match_id, best["user_id"]))

    conn.commit()
    conn.close()

    # return partner info for UI
    return {
        "match_id": match_id,
        "total_fare": total_fare,
        "share_per_user": share,
        "my_ride_id": new_ride_id,
        "partner_ride_id": best["id"],
        "partner_user_id": best["user_id"],
        "partner_name": best["uname"],
        "partner_age": best["ua"],
        "partner_gender": best["ug"]
    }


# صفحات
@app.route("/")
def dashboard():
    # keep your existing dashboard file name here
    return render_template("dashb.html")


@app.route("/autowait")
def autowait():
    conn = get_db()
    cur = conn.cursor()
    cur.execute("SELECT id, name FROM locations ORDER BY name ASC;")
    locations = cur.fetchall()
    conn.close()
    return render_template("autowait.html", locations=locations)


@app.route("/profile")
def profile():
    return render_template("profile.html")


# -------- AUTH APIs (you already have OTP in JS, so backend only checks DB) --------
@app.get("/api/check_email")
def check_email():
    email = (request.args.get("email") or "").strip().lower()
    if not email:
        return jsonify({"exists": False})

    conn = get_db()
    cur = conn.cursor()
    cur.execute("SELECT id FROM users WHERE LOWER(email)=?", (email,))
    r = cur.fetchone()
    conn.close()
    return jsonify({"exists": bool(r)})


@app.post("/api/save_profile")
def save_profile():
    data = request.get_json()
    email = (data.get("email") or "").strip().lower()
    name = (data.get("name") or "").strip()
    age = int(data.get("age") or 0)
    gender = data.get("gender")

    if not email or not name or not age or not gender:
        return jsonify({"status": "error", "message": "Missing fields"}), 400

    conn = get_db()
    cur = conn.cursor()
    try:
        cur.execute("INSERT INTO users (email,name,age,gender) VALUES (?,?,?,?)",
                    (email, name, age, gender))
        conn.commit()
        conn.close()
        return jsonify({"status": "ok"})
    except sqlite3.IntegrityError:
        conn.close()
        return jsonify({"status":"error","message":"Email already registered"}), 409


@app.post("/api/login_success")
def login_success():
    data = request.get_json()
    email = (data.get("email") or "").strip().lower()

    conn = get_db()
    cur = conn.cursor()
    cur.execute("SELECT id, name FROM users WHERE LOWER(email)=?", (email,))
    r = cur.fetchone()
    conn.close()

    if not r:
        return jsonify({"status":"error","message":"Email not registered"}), 404

    return jsonify({"status":"ok","user_id": r["id"], "name": r["name"]})


# -------- Profile / History APIs --------
@app.get("/api/me")
def api_me():
    user_id = int(request.args.get("user_id", 0))
    conn = get_db()
    cur = conn.cursor()
    cur.execute("SELECT id, email, name, age, gender FROM users WHERE id=?", (user_id,))
    r = cur.fetchone()
    conn.close()
    if not r:
        return jsonify({"error": "not_found"}), 404
    return jsonify(dict(r))


@app.get("/api/history")
def api_history():
    """
    Returns BOTH:
    - Solo rides for this user
    - Shared rides that became confirmed (with partner info)
    """
    user_id = int(request.args.get("user_id", 0))
    conn = get_db()
    cur = conn.cursor()

    # SOLO rides
    cur.execute("""
    SELECT
      r.id AS ride_id,
      'solo' AS ride_type,
      r.status AS status,
      r.ride_date, r.ride_time,
      lp.name AS pickup_name,
      ld.name AS dropoff_name
    FROM rides r
    JOIN locations lp ON r.pickup_location_id = lp.id
    JOIN locations ld ON r.dropoff_location_id = ld.id
    WHERE r.user_id = ?
      AND r.ride_type = 'solo'
    ORDER BY r.created_at DESC
    """, (user_id,))
    solo_rows = cur.fetchall()

    # Shared confirmed matches (this user in either ride)
    cur.execute("""
    SELECT
      m.id AS match_id,
      m.share_per_user,
      m.status AS match_status,
      r1.id AS r1_id, r1.user_id AS r1_user,
      r2.id AS r2_id, r2.user_id AS r2_user
    FROM matches m
    JOIN rides r1 ON m.ride1_id = r1.id
    JOIN rides r2 ON m.ride2_id = r2.id
    WHERE (r1.user_id = ? OR r2.user_id = ?)
    ORDER BY m.created_at DESC
    """, (user_id, user_id))
    match_rows = cur.fetchall()

    out = []

    # Format SOLO into same output structure
    for r in solo_rows:
        # rating for this ride
        cur.execute("""
        SELECT rating
        FROM ratings
        WHERE ride_id = ? AND rater_id = ?
        ORDER BY created_at DESC
        LIMIT 1
        """, (r["ride_id"], user_id))
        rat = cur.fetchone()

        out.append({
            "ride_type": "solo",
            "status": r["status"],
            "ride_date": r["ride_date"],
            "ride_time": r["ride_time"],
            "pickup_name": r["pickup_name"],
            "dropoff_name": r["dropoff_name"],
            "partner_name": "",
            "partner_age": "",
            "partner_gender": "",
            "my_rating": rat["rating"] if rat else None,
            "fare_display": 250
        })

    # Format SHARED
    for m in match_rows:
        if m["match_status"] == "cancelled":
            continue  # optional: hide cancelled in history

        # determine my ride and partner ride
        my_ride_id = m["r1_id"] if m["r1_user"] == user_id else m["r2_id"]
        partner_ride_id = m["r2_id"] if my_ride_id == m["r1_id"] else m["r1_id"]

        # my ride details + locations
        cur.execute("""
        SELECT r.status, r.ride_date, r.ride_time, lp.name AS pickup_name, ld.name AS dropoff_name
        FROM rides r
        JOIN locations lp ON r.pickup_location_id = lp.id
        JOIN locations ld ON r.dropoff_location_id = ld.id
        WHERE r.id = ?
        """, (my_ride_id,))
        ride = cur.fetchone()

        # partner user
        cur.execute("""
        SELECT u.name, u.age, u.gender
        FROM rides r
        JOIN users u ON r.user_id = u.id
        WHERE r.id = ?
        """, (partner_ride_id,))
        partner = cur.fetchone()

        # rating (if any)
        cur.execute("""
        SELECT rating
        FROM ratings
        WHERE ride_id = ? AND rater_id = ?
        ORDER BY created_at DESC
        LIMIT 1
        """, (my_ride_id, user_id))
        rat = cur.fetchone()

        out.append({
            "ride_type": "shared",
            "status": ride["status"] if ride else "confirmed",
            "ride_date": ride["ride_date"] if ride else "",
            "ride_time": ride["ride_time"] if ride else "",
            "pickup_name": ride["pickup_name"] if ride else "",
            "dropoff_name": ride["dropoff_name"] if ride else "",
            "partner_name": partner["name"] if partner else "Unknown",
            "partner_age": partner["age"] if partner else "",
            "partner_gender": partner["gender"] if partner else "",
            "my_rating": rat["rating"] if rat else None,
            "fare_display": int(m["share_per_user"] or 150)
        })

    conn.close()
    return jsonify(out)


# -------- Ride APIs --------
@app.post("/api/book_solo_ride")
def book_solo_ride():
    data = request.get_json()
    user_id = int(data["user_id"])
    pickup_id = int(data["pickup_id"])
    dropoff_id = int(data["dropoff_id"])
    ride_date = data["date"]
    ride_time = data["time"]

    conn = get_db()
    cur = conn.cursor()
    cur.execute("""
      INSERT INTO rides (user_id, ride_type, pickup_location_id, dropoff_location_id, ride_date, ride_time, status)
      VALUES (?,?,?,?,?,?,'confirmed')
    """, (user_id, "solo", pickup_id, dropoff_id, ride_date, ride_time))
    ride_id = cur.lastrowid
    conn.commit()
    conn.close()

    return jsonify({"status":"ok","ride_id": ride_id, "fare": 250})


@app.post("/api/book_shared_ride")
def book_shared_ride():
    data = request.get_json()
    user_id = int(data["user_id"])
    pickup_id = int(data["pickup_id"])
    dropoff_id = int(data["dropoff_id"])
    ride_date = data["date"]
    ride_time = data["time"]
    passengers = int(data.get("passengers", 1))
    buddy_pref = data.get("buddy_pref", "any")

    conn = get_db()
    cur = conn.cursor()

    cur.execute("""
      INSERT INTO rides (user_id, ride_type, pickup_location_id, dropoff_location_id,
                         ride_date, ride_time, passengers, buddy_pref, status, expires_at)
      VALUES (?,?,?,?,?,?,?,?, 'waiting', datetime('now', '+30 minutes'))
    """, (user_id, "shared", pickup_id, dropoff_id, ride_date, ride_time, passengers, buddy_pref))
    new_ride_id = cur.lastrowid
    conn.commit()
    conn.close()

    match = find_shared_match(new_ride_id)
    if match:
        return jsonify({"status":"matched", "match": match})
    return jsonify({"status":"waiting", "ride_id": new_ride_id})


@app.post("/api/confirm_match")
def confirm_match():
    data = request.get_json()
    match_id = int(data["match_id"])
    user_id = int(data["user_id"])
    accepted = 1 if bool(data["accepted"]) else 0

    conn = get_db()
    cur = conn.cursor()

    cur.execute("""
        UPDATE match_acceptances
        SET accepted = ?, decided_at = datetime('now')
        WHERE match_id = ? AND user_id = ?
    """, (accepted, match_id, user_id))

    # how many decided? and how many accepted?
    cur.execute("""
        SELECT COUNT(*) AS cnt,
               SUM(CASE WHEN accepted IS NULL THEN 0 ELSE 1 END) AS decided_cnt,
               SUM(CASE WHEN accepted = 1 THEN 1 ELSE 0 END) AS accepted_cnt
        FROM match_acceptances
        WHERE match_id = ?
    """, (match_id,))
    row = cur.fetchone()

    decided_cnt = row["decided_cnt"] or 0
    accepted_cnt = row["accepted_cnt"] or 0

    # we always have 2 acceptance rows
    if decided_cnt == 2:
        if accepted_cnt == 2:
            cur.execute("UPDATE matches SET status='confirmed' WHERE id=?", (match_id,))
            cur.execute("""
                UPDATE rides
                SET status='confirmed'
                WHERE id IN (
                    SELECT ride1_id FROM matches WHERE id=?
                    UNION
                    SELECT ride2_id FROM matches WHERE id=?
                )
            """, (match_id, match_id))
            conn.commit()
            conn.close()
            return jsonify({"status":"confirmed"})
        else:
            cur.execute("UPDATE matches SET status='cancelled' WHERE id=?", (match_id,))
            cur.execute("""
                UPDATE rides
                SET status='waiting'
                WHERE id IN (
                    SELECT ride1_id FROM matches WHERE id=?
                    UNION
                    SELECT ride2_id FROM matches WHERE id=?
                )
            """, (match_id, match_id))
            conn.commit()
            conn.close()
            return jsonify({"status":"cancelled"})

    conn.commit()
    conn.close()
    return jsonify({"status":"pending_other_user"})


@app.get("/api/match_status")
def match_status():
    match_id = int(request.args.get("match_id", 0))
    conn = get_db()
    cur = conn.cursor()
    cur.execute("SELECT status FROM matches WHERE id=?", (match_id,))
    r = cur.fetchone()
    conn.close()
    if not r:
        return jsonify({"status":"not_found"}), 404
    if r["status"] == "confirmed":
        return jsonify({"status":"confirmed"})
    if r["status"] == "cancelled":
        return jsonify({"status":"cancelled"})
    return jsonify({"status":"waiting_confirmation"})


@app.get("/api/waitlist_status")
def waitlist_status():
    ride_id = int(request.args.get("ride_id", 0))
    conn = get_db()
    cur = conn.cursor()

    # already matched?
    cur.execute("""
        SELECT m.id AS match_id, m.status AS m_status
        FROM matches m
        WHERE m.ride1_id = ? OR m.ride2_id = ?
        ORDER BY m.created_at DESC
        LIMIT 1
    """, (ride_id, ride_id))
    m = cur.fetchone()
    if m:
        # build match payload (for UI)
        cur.execute("""
          SELECT r1.id AS r1_id, r1.user_id AS r1_user,
                 r2.id AS r2_id, r2.user_id AS r2_user,
                 m.share_per_user,
                 u1.name AS u1_name, u1.age AS u1_age, u1.gender AS u1_gender,
                 u2.name AS u2_name, u2.age AS u2_age, u2.gender AS u2_gender
          FROM matches m
          JOIN rides r1 ON m.ride1_id = r1.id
          JOIN rides r2 ON m.ride2_id = r2.id
          JOIN users u1 ON r1.user_id = u1.id
          JOIN users u2 ON r2.user_id = u2.id
          WHERE m.id = ?
        """, (m["match_id"],))
        detail = cur.fetchone()
        conn.close()

        # we don’t know which one is “me” here, JS will use my_ride_id from earlier if needed
        # but we can still return partner info by comparing ride_id
        partner_name = detail["u2_name"] if detail["r1_id"] == ride_id else detail["u1_name"]
        partner_age = detail["u2_age"] if detail["r1_id"] == ride_id else detail["u1_age"]
        partner_gender = detail["u2_gender"] if detail["r1_id"] == ride_id else detail["u1_gender"]

        return jsonify({
            "status":"matched",
            "match":{
              "match_id": m["match_id"],
              "share_per_user": detail["share_per_user"],
              "my_ride_id": ride_id,
              "partner_name": partner_name,
              "partner_age": partner_age,
              "partner_gender": partner_gender
            }
        })

    # expired?
    cur.execute("""
        SELECT expires_at IS NOT NULL AND expires_at < datetime('now') AS expired
        FROM rides WHERE id=?
    """, (ride_id,))
    r = cur.fetchone()
    conn.close()

    if r and r["expired"]:
        return jsonify({"status":"expired"})
    return jsonify({"status":"waiting"})


@app.post("/api/rate_ride")
def rate_ride():
    data = request.get_json()
    ride_id = int(data["ride_id"])
    user_id = int(data["user_id"])
    rating = int(data["rating"])
    comment = data.get("comment", "")

    conn = get_db()
    cur = conn.cursor()
    cur.execute("""
        INSERT INTO ratings (ride_id, rater_id, rating, comment)
        VALUES (?,?,?,?)
    """, (ride_id, user_id, rating, comment))

    # optional: mark ride completed after rating
    cur.execute("UPDATE rides SET status='completed' WHERE id=?", (ride_id,))

    conn.commit()
    conn.close()
    return jsonify({"status":"ok"})


if __name__ == "__main__":
    init_db()
    app.run(debug=True)
