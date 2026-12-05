/**
 * DoubtBox — App Logic
 * All event handlers, Firebase operations, QR scanner, and navigation.
 */

// ===== FIREBASE INIT =====
firebase.initializeApp({
  apiKey: "AIzaSyD11uz413rw8NcDi0l3kEBVBUptt2wOXO4",
  authDomain: "doubtbox-39044.firebaseapp.com",
  projectId: "doubtbox-39044",
  storageBucket: "doubtbox-39044.firebasestorage.app",
  messagingSenderId: "52945713156",
  appId: "1:52945713156:web:dcf8414861c07435bf9d51",
  measurementId: "G-VW7WGT2S7C"
});
var db = firebase.firestore();

// ===== AUTHENTICATION =====
// Every visitor gets a Firebase Anonymous Auth session (no login pages).
// The uid is the identity used by Firestore rules: it owns a room as the
// teacher, and owns the questions / feedback / presence it writes.
var authReady = null;

function currentUid() {
  return firebase.auth().currentUser ? firebase.auth().currentUser.uid : "";
}

function ensureAuth() {
  if (!authReady) {
    authReady = new Promise(function (resolve, reject) {
      var unsubscribe = firebase.auth().onAuthStateChanged(function (user) {
        unsubscribe();
        if (user) { resolve(user); return; }
        firebase.auth().signInAnonymously().then(function (cred) {
          resolve(cred.user);
        }).catch(function (err) {
          authReady = null; // allow a retry later
          console.error("Anonymous sign-in failed:", err);
          var msg = "Sign-in failed. ";
          if (err && (err.code === "auth/operation-not-allowed" || err.code === "auth/configuration-not-found" || err.code === "auth/admin-restricted-operation")) {
            msg += "Enable the Anonymous provider in Firebase Console > Authentication.";
          } else {
            msg += "Check your connection and try again.";
          }
          toast(msg, "error");
          reject(err);
        });
      });
    });
  }
  return authReady;
}

function requireAuth(action) {
  ensureAuth().then(function () {
    action();
  }).catch(function () { /* ensureAuth already showed the error */ });
}

// ===== DOM HELPERS =====
function $(id) { return document.getElementById(id); }

// ===== UTILS =====
function debounce(func, wait) {
  var timeout;
  return function() {
    var context = this, args = arguments;
    clearTimeout(timeout);
    timeout = setTimeout(function() {
      func.apply(context, args);
    }, wait);
  };
}

// ===== STATE =====
var SCREENS = ["home", "teacherCreate", "teacherDashboard", "studentJoin", "studentChat", "studentFeedback"];
var currentClassId = "";
var currentPassword = "";
var endTimeGlobal = 0;
var timerInterval = null;
var html5QrCode = null;
var scannerRunning = false;
var questionsUnsubscribe = null;
var studentPrivateUnsubscribe = null;
var studentPublicUnsubscribe = null;
var classUnsubscribe = null;
var feedbackUnsubscribe = null;
var liveStudentsUnsubscribe = null;
var presenceInterval = null;
var userRole = ""; // "teacher" or "student"
var currentQuestionFilter = "all"; // "all", "pending", "solved"
var currentFeedbackFilter = "all"; // "all", "positive", "negative"
var questionsLoaded = false;
var feedbackLoaded = false;

// Debounced renderers
var debouncedRenderQuestions = debounce(renderQuestions, 100);
var debouncedRenderStudentQuestions = debounce(renderStudentQuestions, 100);
var debouncedRenderFeedback = debounce(renderFeedback, 100);

// ===== TOAST =====
function toast(msg, type) {
  type = type || "success";
  var el = document.createElement("div");
  el.className = "toast " + type;
  el.textContent = msg;
  $("toastContainer").appendChild(el);
  setTimeout(function () {
    el.style.opacity = "0";
    setTimeout(function () { el.remove(); }, 300);
  }, 3000);
}

// Wraps the error callback of an onSnapshot listener so realtime failures
// are never silent (they used to be for every listener except class status).
function listenerError(label) {
  return function (error) {
    console.error(label + " listener error:", error);
    var code = error && error.code;
    if (code === "permission-denied") {
      toast("Permission denied while loading " + label + ". Check Firestore rules.", "error");
    } else if (code === "unavailable") {
      toast("Connection lost while loading " + label + ". It will retry automatically.", "error");
    } else {
      toast("Failed to load " + label + ".", "error");
    }
  };
}

// ===== NAVIGATION =====
function showScreen(id, skipHistory) {
  // Stop QR scanner if leaving student join
  if ((scannerRunning || scannerStarting) && id !== "studentJoin") {
    stopScanner();
  }
  for (var i = 0; i < SCREENS.length; i++) {
    var el = $(SCREENS[i]);
    if (el) el.classList.add("hidden");
  }
  var target = $(id);
  if (target) target.classList.remove("hidden");
  $("backBtn").classList.toggle("hidden", id === "home");
  
  if (!skipHistory) {
    history.pushState({ screen: id }, "", "");
  }

  window.scrollTo({ top: 0, behavior: "smooth" });
}

function goHome() { 
  // Cleanup
  if (timerInterval) clearInterval(timerInterval);
  if (presenceInterval) clearInterval(presenceInterval);
  if (questionsUnsubscribe) questionsUnsubscribe();
  if (studentPrivateUnsubscribe) studentPrivateUnsubscribe();
  if (studentPublicUnsubscribe) studentPublicUnsubscribe();
  if (classUnsubscribe) classUnsubscribe();
  if (feedbackUnsubscribe) feedbackUnsubscribe();
  if (liveStudentsUnsubscribe) liveStudentsUnsubscribe();
  
  allQuestions = [];
  studentQuestionsCache = [];
  allFeedback = [];
  
  switchDashboardTab('questions'); // Reset to questions tab
  clearState();
  showScreen("home"); 
}
function showTeacher() { showScreen("teacherCreate"); }
function showStudent() { showScreen("studentJoin"); }

// ===== TEACHER: TOGGLE CUSTOM DURATION =====
function toggleCustom() {
  var isCustom = $("durationSelect").value === "custom";
  $("customGroup").classList.toggle("hidden", !isCustom);
  if (isCustom) $("customDuration").focus();
}

// ===== URL HELPERS =====
function isLocalHost() {
  return ["localhost", "127.0.0.1", "::1"].indexOf(location.hostname) !== -1;
}

function getShareUrl() {
  if ((location.protocol === "http:" || location.protocol === "https:") && !isLocalHost()) {
    return location.origin + location.pathname + "?class=" + currentClassId + "&pass=" + currentPassword;
  }
  return "CLASS:" + currentClassId + " | PASS:" + currentPassword;
}

// ===== TEACHER: CREATE CLASS =====
function generateRoomId() {
  return Math.random().toString(36).substring(2, 7).toUpperCase();
}

function createClass() {
  var name = $("className").value.trim();
  var password = $("classPassword").value.trim();
  var sel = $("durationSelect").value;
  var duration;

  if (sel === "custom") {
    duration = parseInt($("customDuration").value, 10);
  } else {
    duration = parseInt(sel, 10);
  }

  if (!name) { toast("Enter a class name", "error"); return; }
  if (!password) { toast("Set a password for students", "error"); return; }
  if (!duration || duration <= 0) { toast("Enter a valid duration", "error"); return; }

  var uid = currentUid();
  if (!uid) { toast("Sign-in is not ready yet. Please try again.", "error"); return; }

  var btn = $("generateRoomBtn");
  if (btn.disabled) return;
  var originalLabel = btn.textContent;
  btn.disabled = true;
  btn.textContent = "Creating room...";

  var startTime = Date.now();
  var endTime = startTime + duration * 60000;
  var roomId = generateRoomId();
  var roomPassword = password.toUpperCase();
  var classRef = db.collection("classes").doc(roomId);

  // Never overwrite an existing room: IDs are short, collisions are possible.
  classRef.get().then(function (doc) {
    if (doc.exists) {
      roomId = generateRoomId();
      classRef = db.collection("classes").doc(roomId);
    }
    return classRef.set({
      className: name,
      password: roomPassword,
      duration: duration,
      startTime: startTime,
      endTime: endTime,
      expiresAt: new Date(endTime),
      teacherUid: uid
    });
  }).then(function () {
    // Only open the dashboard once the room really exists in Firestore.
    currentClassId = roomId;
    currentPassword = roomPassword;
    endTimeGlobal = endTime;

    $("dashClassName").textContent = name;
    $("displayClassId").textContent = currentClassId;
    $("displayPassword").textContent = currentPassword;

    showScreen("teacherDashboard");

    // QR Code
    var qrData = getShareUrl();
    QRCode.toCanvas($("qrCanvas"), qrData, { width: 180, margin: 1 }, function (err) {
      if (err) console.error("QR Error:", err);
    });

    startTimer();
    listenQuestions();
    listenFeedback();
    listenLiveStudents();
    listenClassStatus();

    userRole = "teacher";
    saveState();
    toast("Room created successfully!");
  }).catch(function (err) {
    console.error("Create room failed:", err);
    if (err && err.code === "permission-denied") {
      toast("Permission denied creating the room. Check Firestore rules.", "error");
    } else if (err && err.code === "unavailable") {
      toast("You appear to be offline. Try again when connected.", "error");
    } else {
      toast("Failed to create room. Try again.", "error");
    }
  }).then(function () {
    btn.disabled = false;
    btn.textContent = originalLabel;
  });
}

// ===== TEACHER: RE-JOIN CLASS =====
function rejoinClassTeacher() {
  var id = $("rejoinClassId").value.trim().toUpperCase();
  var pass = $("rejoinPassword").value.trim().toUpperCase();

  if (!id) { toast("Enter the class ID", "error"); return; }
  if (!pass) { toast("Enter the password", "error"); return; }

  db.collection("classes").doc(id).get().then(function (doc) {
    if (!doc.exists) { toast("Invalid Class ID", "error"); return; }
    
    var d = doc.data();
    if (d.password !== pass) { toast("Wrong password", "error"); return; }
    // Teacher powers belong to the browser session that created the room.
    if (d.teacherUid !== currentUid()) {
      toast("This room belongs to another teacher session. Open it in the browser that created it.", "error");
      return;
    }

    // Restore state
    currentClassId = id;
    currentPassword = d.password;
    endTimeGlobal = d.endTime;

    // Show dashboard
    $("dashClassName").textContent = d.className;
    $("displayClassId").textContent = currentClassId;
    $("displayPassword").textContent = currentPassword;

    showScreen("teacherDashboard");

    // QR Code
    var qrData = getShareUrl();
    QRCode.toCanvas($("qrCanvas"), qrData, { width: 180, margin: 1 }, function (err) {
      if (err) console.error("QR Error:", err);
    });

    startTimer();
    listenQuestions();
    listenFeedback();
    listenLiveStudents();
    listenClassStatus();

    // Save state

    // Save state
    userRole = "teacher";
    saveState();

    toast("Welcome back!");
  }).catch(function (err) {
    console.error(err);
    toast("Connection error. Try again.", "error");
  });
}

// ===== COPY & SHARE =====
function copyId() {
  navigator.clipboard.writeText(currentClassId).then(function () { toast("Class ID copied!"); });
}

function copyPass() {
  navigator.clipboard.writeText(currentPassword).then(function () { toast("Password copied!"); });
}

function copyLink() {
  var url = getShareUrl();
  navigator.clipboard.writeText(url).then(function () { toast("Invite link copied!"); });
}

function shareWhatsApp() {
  var url = getShareUrl();
  var text = "📚 Join my DoubtBox class!\n\nClass ID: " + currentClassId + "\nPassword: " + currentPassword + "\n\n" + url;
  window.open("https://wa.me/?text=" + encodeURIComponent(text), "_blank");
}

// ===== TIMER =====
function startTimer() {
  if (timerInterval) clearInterval(timerInterval);
  var display = $("timerDisplay");

  timerInterval = setInterval(function () {
    var diff = endTimeGlobal - Date.now();
    if (diff <= 0) {
      display.textContent = "⛔ Class Ended";
      display.classList.add("expired");
      clearInterval(timerInterval);
      timerInterval = null;
      return;
    }
    var min = Math.floor(diff / 60000);
    var sec = Math.floor((diff % 60000) / 1000).toString().padStart(2, "0");
    display.textContent = "⏳ " + min + ":" + sec;
  }, 1000);
}

// ===== LISTEN QUESTIONS (Teacher) =====
// ===== TEACHER: FILTERS =====
function setFilter(filter) {
  currentQuestionFilter = filter;
  // Update UI buttons
  document.querySelectorAll("#questionsTabContent .filter-btn").forEach(function(btn) {
    btn.classList.toggle("active", btn.id === "filter" + filter.charAt(0).toUpperCase() + filter.slice(1));
  });
  // Use debounced version
  debouncedRenderQuestions();
}

function switchDashboardTab(tab) {
  if (tab === "questions") {
    $("questionsTabContent").classList.remove("hidden");
    $("feedbackTabContent").classList.add("hidden");
    $("tabQuestions").classList.add("active");
    $("tabFeedback").classList.remove("active");
  } else {
    $("questionsTabContent").classList.add("hidden");
    $("feedbackTabContent").classList.remove("hidden");
    $("tabQuestions").classList.remove("active");
    $("tabFeedback").classList.add("active");
  }
}

function listenQuestions() {
  if (questionsUnsubscribe) questionsUnsubscribe();
  allQuestions = []; // Clear cache
  questionsLoaded = false;
  renderQuestions(); // Clear DOM

  questionsUnsubscribe = db.collection("questions")
    .where("classId", "==", currentClassId)
    .onSnapshot(function (snapshot) {
      questionsLoaded = true;
      snapshot.docChanges().forEach(function(change) {
        var docId = change.doc.id;
        var data = change.doc.data();
        
        if (change.type === "added") {
          // Check if already in array (prevent duplicates from multiple listeners if any)
          if (!allQuestions.find(q => q.id === docId)) {
            allQuestions.push({ id: docId, data: data });
          }
        } else if (change.type === "modified") {
          var index = allQuestions.findIndex(q => q.id === docId);
          if (index !== -1) allQuestions[index].data = data;
        } else if (change.type === "removed") {
          allQuestions = allQuestions.filter(q => q.id !== docId);
        }
      });

      debouncedRenderQuestions();
    }, listenerError("questions"));
}

function renderQuestions() {
  var total = allQuestions.length;
  var solved = allQuestions.filter(q => q.data.solved).length;
  var pending = total - solved;

  $("statTotal").textContent = total;
  $("statSolved").textContent = solved;
  $("statPending").textContent = pending;

  var container = $("questionsContainer");

  if (!questionsLoaded) {
    container.innerHTML = '<div class="empty-state"><div class="empty-icon">⏳</div><p>Loading questions...</p></div>';
    return;
  }
  
  // Filter
  var filtered = allQuestions.filter(function(q) {
    if (currentQuestionFilter === "pending") return !q.data.solved;
    if (currentQuestionFilter === "solved") return q.data.solved;
    return true;
  });

  // Sort by timestamp descending
  filtered.sort(function(a, b) {
    var timeA = a.data.timestamp ? a.data.timestamp.toMillis() : 0;
    var timeB = b.data.timestamp ? b.data.timestamp.toMillis() : 0;
    return timeB - timeA;
  });

  if (filtered.length === 0) {
    container.innerHTML =
      '<div class="empty-state">' +
      '<div class="empty-icon">💬</div>' +
      "<p>" + (currentQuestionFilter === "all" ? "No questions yet." : "No " + currentQuestionFilter + " questions.") + "</p>" +
      "</div>";
    return;
  }

  // Remove empty state if it exists
  var empty = container.querySelector(".empty-state");
  if (empty) empty.remove();

  // Create/Update cards without clearing innerHTML
  filtered.forEach(function (item, index) {
    var d = item.data;
    var docId = item.id;
    var cardId = "q-card-" + docId;
    var card = $(cardId);

    if (!card) {
      card = document.createElement("div");
      card.className = "question-card fade-in";
      card.id = cardId;
      container.insertBefore(card, container.children[index]);
    } else {
      // Reorder if necessary
      if (container.children[index] !== card) {
        container.insertBefore(card, container.children[index]);
      }
    }

    // UPDATE CARD CONTENT
    var header = card.querySelector(".q-header");
    if (!header) {
      header = document.createElement("div");
      header.className = "q-header";
      card.appendChild(header);
    }

    var qText = header.querySelector(".q-text");
    if (!qText) {
      qText = document.createElement("div");
      qText.className = "q-text";
      header.appendChild(qText);
    }
    if (qText.textContent !== d.question) qText.textContent = d.question;

    var pill = header.querySelector(".q-pill");
    if (!pill) {
      pill = document.createElement("span");
      header.appendChild(pill);
    }
    var pillClass = "q-pill " + (d.solved ? "solved" : "pending");
    if (pill.className !== pillClass) pill.className = pillClass;
    var pillText = d.solved ? "✓ Solved" : "● Pending";
    if (pill.textContent !== pillText) pill.textContent = pillText;

    var answerDiv = card.querySelector(".q-answer");
    if (!answerDiv) {
      answerDiv = document.createElement("div");
      answerDiv.className = "q-answer";
      card.appendChild(answerDiv);
    }
    var answerText = d.answer ? "💡 " + d.answer : "No answer yet";
    if (answerDiv.textContent !== answerText) answerDiv.textContent = answerText;

    // Actions
    var actions = card.querySelector(".q-actions");
    if (d.solved) {
      if (actions) actions.remove();
    } else {
      if (!actions) {
        actions = document.createElement("div");
        actions.className = "q-actions";
        
        var visibilityBtn = document.createElement("button");
        visibilityBtn.className = "btn";
        visibilityBtn.style.padding = "8px 12px";
        visibilityBtn.style.fontSize = "12px";
        actions.appendChild(visibilityBtn);

        var input = document.createElement("input");
        input.className = "form-input";
        input.placeholder = "Type answer...";
        actions.appendChild(input);

        var replyBtn = document.createElement("button");
        replyBtn.className = "btn btn-secondary";
        replyBtn.style.padding = "8px 16px";
        replyBtn.textContent = "Reply";
        actions.appendChild(replyBtn);

        var solveBtn = document.createElement("button");
        solveBtn.className = "btn btn-success";
        solveBtn.style.padding = "8px 16px";
        solveBtn.textContent = "✓";
        actions.appendChild(solveBtn);
        
        card.appendChild(actions);
      }

      // Update Visibility Button
      var vBtn = actions.querySelector(".btn:not(.btn-secondary):not(.btn-success)");
      var vBtnClass = "btn " + (d.isPublic ? "btn-secondary" : "btn-primary");
      if (vBtn.className !== vBtnClass) vBtn.className = vBtnClass;
      var vBtnText = d.isPublic ? "🙈 Hide" : "👁️ Public";
      if (vBtn.textContent !== vBtnText) vBtn.textContent = vBtnText;
      vBtn.onclick = function() { toggleVisibility(docId, d.isPublic); };

      // Update Input & Buttons
      var inp = actions.querySelector(".form-input");
      inp.id = "ans-" + docId;
      if (d.answer && inp.value !== d.answer && !inp.matches(':focus')) {
        inp.value = d.answer;
      }

      actions.querySelector(".btn-secondary").onclick = function() { answerQuestion(docId); };
      actions.querySelector(".btn-success").onclick = function() { solveQuestion(docId); };
    }
  });

  // Cleanup: Remove cards that are no longer in the filtered list
  var filteredIds = filtered.map(q => "q-card-" + q.id);
  Array.from(container.children).forEach(child => {
    if (child.id && child.id.startsWith("q-card-") && !filteredIds.includes(child.id)) {
      child.remove();
    }
  });
}

// ===== TEACHER: FEEDBACK =====
function requestFeedback() {
  if (!currentClassId) return;
  db.collection("classes").doc(currentClassId).update({
    feedbackRequested: true,
    feedbackRequestedAt: firebase.firestore.FieldValue.serverTimestamp()
  }).then(function() {
    toast("Feedback form sent to all students! 📢");
    var btn = $("requestFeedbackBtn");
    if (btn) {
      btn.textContent = "📢 Feedback Requested ✅";
      btn.classList.replace("btn-primary", "btn-secondary");
      btn.style.opacity = "0.7";
      btn.disabled = true;
    }
  }).catch(function(err) {
    console.error(err);
    toast("Failed to send feedback request", "error");
  });
}

var allFeedback = [];

function setFeedbackFilter(filter) {
  currentFeedbackFilter = filter;
  var btns = $("feedbackResultsSection").querySelectorAll(".filter-btn");
  btns.forEach(function(b) {
    var txt = b.textContent.toLowerCase();
    b.classList.toggle("active", 
      (filter === "all" && txt === "all") ||
      (filter === "positive" && txt === "positive") ||
      (filter === "negative" && txt.includes("attention"))
    );
  });
  renderFeedback();
}

function listenFeedback() {
  if (feedbackUnsubscribe) feedbackUnsubscribe();
  allFeedback = []; // Clear cache
  feedbackLoaded = false;
  renderFeedback(); // Clear DOM

  feedbackUnsubscribe = db.collection("feedback")
    .where("classId", "==", currentClassId)
    .onSnapshot(function(snapshot) {
      feedbackLoaded = true;
      snapshot.docChanges().forEach(function(change) {
        var docId = change.doc.id;
        var data = change.doc.data();
        if (change.type === "added") allFeedback.push({ id: docId, data: data });
        else if (change.type === "modified") {
          var idx = allFeedback.findIndex(f => f.id === docId);
          if (idx !== -1) allFeedback[idx].data = data;
        }
        else if (change.type === "removed") allFeedback = allFeedback.filter(f => f.id !== docId);
      });
      renderFeedback();
    }, listenerError("feedback"));
}

function renderFeedback() {
  var container = $("feedbackContainer");

  if (!feedbackLoaded) {
    container.innerHTML = '<div class="empty-state"><div class="empty-icon">⏳</div><p>Loading feedback...</p></div>';
    return;
  }

  if (allFeedback.length === 0) {
    container.innerHTML = '<div class="empty-state"><div class="empty-icon">📝</div><p>No feedback received yet.</p></div>';
    return;
  }

  // Remove empty state
  var empty = container.querySelector(".empty-state");
  if (empty) empty.remove();

  var filtered = allFeedback.filter(function(f) {
    if (currentFeedbackFilter === "positive") return parseInt(f.data.rating) >= 4;
    if (currentFeedbackFilter === "negative") return parseInt(f.data.rating) <= 2;
    return true;
  });

  filtered.forEach(function(item, index) {
    var d = item.data;
    var docId = item.id;
    var cardId = "f-card-" + docId;
    var card = $(cardId);

    if (!card) {
      card = document.createElement("div");
      card.className = "feedback-card fade-in";
      card.id = cardId;
      container.insertBefore(card, container.children[index]);
    } else {
      if (container.children[index] !== card) {
        container.insertBefore(card, container.children[index]);
      }
    }

    var stars = "⭐".repeat(parseInt(d.rating, 10));
    
    // Update card content if changed
    var header = card.querySelector(".f-header");
    if (!header) {
      header = document.createElement("div");
      header.className = "f-header";
      card.appendChild(header);
    }

    var nameBox = header.querySelector(".f-name-box");
    if (!nameBox) {
      nameBox = document.createElement("div");
      nameBox.className = "f-name-box";
      header.appendChild(nameBox);
    }

    var name = nameBox.querySelector(".f-name");
    if (!name) {
      name = document.createElement("div");
      name.className = "f-name";
      nameBox.appendChild(name);
    }
    if (name.textContent !== d.studentName) name.textContent = d.studentName;

    var usn = nameBox.querySelector(".f-usn");
    if (!usn) {
      usn = document.createElement("div");
      usn.className = "f-usn";
      nameBox.appendChild(usn);
    }
    var usnText = d.usn || "No USN";
    if (usn.textContent !== usnText) usn.textContent = usnText;

    var rating = header.querySelector(".f-rating");
    if (!rating) {
      rating = document.createElement("div");
      rating.className = "f-rating";
      header.appendChild(rating);
    }
    if (rating.textContent !== stars) rating.textContent = stars;

    var comment = card.querySelector(".f-comment");
    if (!comment) {
      comment = document.createElement("div");
      comment.className = "f-comment";
      card.appendChild(comment);
    }
    var commentText = d.comment || "No comment provided.";
    if (comment.textContent !== commentText) comment.textContent = commentText;
  });

  // Cleanup
  var filteredIds = filtered.map(f => "f-card-" + f.id);
  Array.from(container.children).forEach(child => {
    if (child.id && child.id.startsWith("f-card-") && !filteredIds.includes(child.id)) {
      child.remove();
    }
  });
}

function listenLiveStudents() {
  if (liveStudentsUnsubscribe) liveStudentsUnsubscribe();

  liveStudentsUnsubscribe = db.collection("students")
    .where("classId", "==", currentClassId)
    .onSnapshot(function(snapshot) {
      var now = Date.now();
      var liveCount = 0;
      
      snapshot.forEach(function(doc) {
        var d = doc.data();
        // Count as live if seen in the last 60 seconds
        var lastSeen = d.lastSeen ? d.lastSeen.toMillis() : 0;
        if (now - lastSeen < 60000) {
          liveCount++;
        }
      });
      
      $("statLive").textContent = liveCount;
    }, listenerError("live students"));
}

function exportFeedbackToCSV() {
  if (!currentClassId) return;
  db.collection("feedback")
    .where("classId", "==", currentClassId)
    .get()
    .then(function(snapshot) {
      if (snapshot.empty) {
        toast("No feedback to export!", "error");
        return;
      }

      var csvContent = "data:text/csv;charset=utf-8,";
      csvContent += "Student Name,USN,Rating,Comment,Timestamp\n";

      snapshot.forEach(function(doc) {
        var d = doc.data();
        var row = [
          '"' + (d.studentName || "") + '"',
          '"' + (d.usn || "") + '"',
          '"' + (d.rating || "") + '"',
          '"' + (d.comment || "").replace(/"/g, '""') + '"',
          '"' + (d.timestamp ? d.timestamp.toDate().toLocaleString() : "") + '"'
        ].join(",");
        csvContent += row + "\n";
      });

      var encodedUri = encodeURI(csvContent);
      var link = document.createElement("a");
      link.setAttribute("href", encodedUri);
      link.setAttribute("download", "feedback_" + currentClassId + ".csv");
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      toast("Exported feedback successfully! 📥");
    }).catch(function(err) {
      console.error(err);
      toast("Export failed", "error");
    });
}

function exportClassReportToCSV() {
  if (!currentClassId) return;
  db.collection("questions")
    .where("classId", "==", currentClassId)
    .get()
    .then(function(snapshot) {
      if (snapshot.empty) {
        toast("No questions to export!", "error");
        return;
      }

      var csvContent = "data:text/csv;charset=utf-8,";
      csvContent += "Status,Question,Answer,Student Name,Timestamp\n";

      snapshot.forEach(function(doc) {
        var d = doc.data();
        var status = d.solved ? "SOLVED" : "PENDING";
        var row = [
          '"' + status + '"',
          '"' + (d.question || "").replace(/"/g, '""') + '"',
          '"' + (d.answer || "").replace(/"/g, '""') + '"',
          '"' + (d.studentName || "") + '"',
          '"' + (d.timestamp ? (d.timestamp.toDate ? d.timestamp.toDate().toLocaleString() : new Date(d.timestamp).toLocaleString()) : "") + '"'
        ].join(",");
        csvContent += row + "\n";
      });

      var encodedUri = encodeURI(csvContent);
      var link = document.createElement("a");
      link.setAttribute("href", encodedUri);
      link.setAttribute("download", "class_report_" + currentClassId + ".csv");
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      toast("Class report exported successfully! 📊");
    }).catch(function(err) {
      console.error(err);
      toast("Export failed", "error");
    });
}

function answerQuestion(id) {
  var input = $("ans-" + id);
  if (!input) return;
  var ans = input.value.trim();
  if (!ans) { toast("Write an answer first", "error"); return; }
  db.collection("questions").doc(id).update({ answer: ans }).then(function () {
    toast("Answer sent!");
  }).catch(function () {
    toast("Failed to send answer", "error");
  });
}

function solveQuestion(id) {
  db.collection("questions").doc(id).update({ solved: true }).then(function () {
    toast("Marked as solved!");
  }).catch(function () {
    toast("Failed to update", "error");
  });
}

function toggleVisibility(id, currentState) {
  var newState = !currentState;
  db.collection("questions").doc(id).update({ isPublic: newState }).then(function () {
    toast(newState ? "Question is now public!" : "Question hidden from students.");
  }).catch(function () {
    toast("Failed to change visibility", "error");
  });
}

// ===== STUDENT: JOIN =====
function joinClass(e) {
  if (e) e.preventDefault();
  var name = $("joinName").value.trim();
  var id = $("joinId").value.trim().toUpperCase();
  var pass = $("joinPassword").value.trim().toUpperCase();

  if (!name) { toast("Enter your name", "error"); return; }
  if (!id) { toast("Enter the class ID", "error"); return; }
  if (!pass) { toast("Enter the password", "error"); return; }

  var btn = $("joinForm").querySelector("button[type=submit]");
  if (btn && btn.disabled) return;
  var originalLabel = btn ? btn.textContent : "";
  if (btn) { btn.disabled = true; btn.textContent = "Joining..."; }

  db.collection("classes").doc(id).get().then(function (doc) {
    if (!doc.exists) { toast("Invalid Class ID", "error"); return; }

    var d = doc.data();
    if (d.password !== pass) { toast("Wrong password", "error"); return; }
    if (d.endTime && Date.now() > d.endTime) {
      toast("This class has already ended.", "error");
      return;
    }

    currentClassId = id;
    currentPassword = pass;
    endTimeGlobal = d.endTime || 0;
    $("studentClassLabel").textContent = 'Joined "' + d.className + '" as ' + name;
    $("feedbackName").value = name; // Pre-fill feedback name
    showScreen("studentChat");
    toast("Welcome to " + d.className + "!");

    // Save state
    userRole = "student";
    saveState();

    listenStudentQuestions();
    listenClassStatus();
    startPresence();
  }).catch(function (err) {
    console.error("Join failed:", err);
    if (err && err.code === "permission-denied") {
      toast("Permission denied. Firestore rules are blocking room access.", "error");
    } else if (err && err.code === "unavailable") {
      toast("You appear to be offline. Try again when connected.", "error");
    } else {
      toast("Connection error. Try again.", "error");
    }
  }).then(function () {
    if (btn) { btn.disabled = false; btn.textContent = originalLabel; }
  });
}

// ===== STUDENT: SEND QUESTION =====
function sendQuestion() {
  var q = $("questionInput").value.trim();
  var name = $("joinName").value.trim();
  if (!q) { toast("Type a question first", "error"); return; }
  if (endTimeGlobal && Date.now() > endTimeGlobal) {
    toast("This class has ended. You can't send new doubts.", "error");
    return;
  }

  db.collection("questions").add({
    classId: currentClassId,
    studentName: name,
    question: q,
    answer: "",
    solved: false,
    isPublic: false,
    timestamp: firebase.firestore.FieldValue.serverTimestamp(),
    authorUid: currentUid()
  }).then(function () {
    toast("Question sent privately to the teacher!");
    $("questionInput").value = "";
  }).catch(function (err) {
    console.error("Send question failed:", err);
    if (err && err.code === "permission-denied") {
      toast("Permission denied sending the question. Check Firestore rules.", "error");
    } else {
      toast("Failed to send question", "error");
    }
  });
}

// ===== STUDENT: LISTEN =====
// ===== STUDENT: FILTERS & RENDERING =====
var studentQuestionsCache = [];

function listenStudentQuestions() {
  // Unsubscribe from any existing listeners
  if (studentPrivateUnsubscribe) studentPrivateUnsubscribe();
  if (studentPublicUnsubscribe) studentPublicUnsubscribe();
  
  studentQuestionsCache = []; // Clear cache
  renderStudentQuestions(); // Clear DOM
  var myUid = currentUid();

  // Helper to handle snapshot updates from both listeners
  function handleSnapshot(snapshot) {
    snapshot.docChanges().forEach(function(change) {
      var docId = change.doc.id;
      var d = change.doc.data();
      
      if (change.type === "added") {
        // Prevent duplicates (in case a question is both mine and public)
        if (!studentQuestionsCache.find(q => q.id === docId)) {
          studentQuestionsCache.push({ id: docId, data: d });
        }
      } else if (change.type === "modified") {
        var idx = studentQuestionsCache.findIndex(q => q.id === docId);
        if (idx !== -1) studentQuestionsCache[idx].data = d;
      } else if (change.type === "removed") {
        studentQuestionsCache = studentQuestionsCache.filter(q => q.id !== docId);
      }
    });
    debouncedRenderStudentQuestions();
  }

  // Listener 1: My own questions (even if private)
  studentPrivateUnsubscribe = db.collection("questions")
    .where("classId", "==", currentClassId)
    .where("authorUid", "==", myUid)
    .onSnapshot(handleSnapshot, listenerError("your questions"));

  // Listener 2: Public questions from anyone
  studentPublicUnsubscribe = db.collection("questions")
    .where("classId", "==", currentClassId)
    .where("isPublic", "==", true)
    .onSnapshot(handleSnapshot, listenerError("class questions"));
}

function renderStudentQuestions() {
  var container = $("studentResponses");
  var myUid = currentUid();

  if (studentQuestionsCache.length === 0) {
    container.innerHTML =
      '<div class="empty-state">' +
      '<div class="empty-icon">🤔</div>' +
      "<p>No questions yet. Your questions and public ones will appear here.</p>" +
      "</div>";
    return;
  }

  // Remove empty state if it exists
  var empty = container.querySelector(".empty-state");
  if (empty) empty.remove();

  // Sort descending (latest first)
  var sorted = [].concat(studentQuestionsCache);
  sorted.sort(function(a, b) {
    var timeA = a.data.timestamp ? a.data.timestamp.toMillis() : 0;
    var timeB = b.data.timestamp ? b.data.timestamp.toMillis() : 0;
    return timeB - timeA;
  });

  // Create/Update cards without clearing innerHTML
  sorted.forEach(function (item, index) {
    var d = item.data;
    var docId = item.id;
    var cardId = "sq-card-" + docId;
    var card = $(cardId);

    if (!card) {
      card = document.createElement("div");
      card.className = "student-q-card fade-in";
      card.id = cardId;
      container.insertBefore(card, container.children[index]);
    } else {
      // Reorder if necessary
      if (container.children[index] !== card) {
        container.insertBefore(card, container.children[index]);
      }
    }

    // UPDATE CARD CONTENT
    var header = card.querySelector(".sq-header-wrapper"); // Use a wrapper class to find it
    if (!header) {
      header = document.createElement("div");
      header.className = "sq-header-wrapper";
      header.style.display = "flex";
      header.style.justifyContent = "space-between";
      header.style.alignItems = "flex-start";
      header.style.marginBottom = "8px";
      card.appendChild(header);
    }

    var isMine = (d.authorUid === myUid);
    var question = header.querySelector(".sq-question");
    if (!question) {
      question = document.createElement("div");
      question.className = "sq-question";
      question.style.marginBottom = "0";
      header.appendChild(question);
    }
    var qText = (isMine ? "🙋‍♂️ You: " : "❓ ") + d.question;
    if (question.textContent !== qText) question.textContent = qText;

    var pill = header.querySelector(".q-pill");
    if (!pill) {
      pill = document.createElement("span");
      pill.style.fontSize = "10px";
      header.appendChild(pill);
    }
    var pillClass = "q-pill " + (d.solved ? "solved" : "pending");
    if (pill.className !== pillClass) pill.className = pillClass;
    var pillText = d.solved ? "✓ Solved" : "● Pending";
    if (pill.textContent !== pillText) pill.textContent = pillText;

    var answer = card.querySelector(".sq-answer");
    if (!answer) {
      answer = document.createElement("div");
      card.appendChild(answer);
    }
    var answerClass = "sq-answer" + (d.answer || d.solved ? " answered" : "");
    if (answer.className !== answerClass) answer.className = answerClass;
    
    var answerText = "";
    if (d.answer) {
      answerText = "💡 " + d.answer;
    } else if (d.solved) {
      answerText = "✅ Marked as solved by teacher";
    } else if (!d.isPublic) {
      answerText = "⏳ Hidden from class (Only visible to you)";
    } else {
      answerText = "⏳ Waiting for teacher...";
    }
    if (answer.textContent !== answerText) answer.textContent = answerText;
  });

  // Cleanup: Remove cards that are no longer in the cache
  var cachedIds = studentQuestionsCache.map(q => "sq-card-" + q.id);
  Array.from(container.children).forEach(child => {
    if (child.id && child.id.startsWith("sq-card-") && !cachedIds.includes(child.id)) {
      child.remove();
    }
  });
}

function listenClassStatus() {
  if (classUnsubscribe) classUnsubscribe();

  classUnsubscribe = db.collection("classes").doc(currentClassId)
    .onSnapshot(function(doc) {
      if (!doc.exists) {
        toast("This room no longer exists.", "error");
        return;
      }
      var d = doc.data();
      if (d.endTime) endTimeGlobal = d.endTime;
      if (d.feedbackRequested) {
        if (userRole === "student") {
          $("studentGiveFeedbackBtn").classList.remove("hidden");
          if (!$("feedbackName").value) {
            $("feedbackName").value = $("joinName").value.trim();
          }
        } else if (userRole === "teacher") {
          var btn = $("requestFeedbackBtn");
          if (btn) {
            btn.textContent = "📢 Feedback Requested ✅";
            btn.classList.replace("btn-primary", "btn-secondary");
            btn.style.opacity = "0.7";
            btn.disabled = true;
          }
        }
      } else {
        if (userRole === "student") {
          $("studentGiveFeedbackBtn").classList.add("hidden");
        }
      }
    }, function(error) {
      console.error("Status Listener Error:", error);
      if (error && error.code === "permission-denied") {
        toast("Permission denied reading the room status. Check Firestore rules.", "error");
      } else {
        toast("Lost connection to the room status. It will retry automatically.", "error");
      }
    });
}

function submitFeedback() {
  var usn = $("feedbackUsn").value.trim();
  var rating = $("feedbackRating").value;
  var comment = $("feedbackComment").value.trim();
  var name = $("feedbackName").value;

  if (!usn) { toast("Please enter your USN", "error"); return; }
  if (["1", "2", "3", "4", "5"].indexOf(String(rating)) === -1) {
    toast("Choose a valid rating", "error");
    return;
  }

  db.collection("feedback").add({
    classId: currentClassId,
    studentName: name,
    usn: usn,
    rating: rating,
    comment: comment,
    timestamp: firebase.firestore.FieldValue.serverTimestamp(),
    authorUid: currentUid()
  }).then(function() {
    $("studentFeedback").querySelector(".glass-card").classList.add("hidden");
    $("feedbackThanks").classList.remove("hidden");
    toast("Feedback submitted! Thank you.");
    if (presenceInterval) clearInterval(presenceInterval);
  }).catch(function(err) {
    console.error(err);
    if (err && err.code === "permission-denied") {
      toast("Permission denied submitting feedback. Check Firestore rules.", "error");
    } else {
      toast("Failed to submit feedback", "error");
    }
  });
}

function startPresence() {
  if (presenceInterval) clearInterval(presenceInterval);
  
  var name = $("joinName").value.trim();
  var uid = currentUid();
  if (!uid) return;
  // Keyed by uid, so two students with the same name don't overwrite each other.
  var studentDocId = currentClassId + "_" + uid;

  function update() {
    db.collection("students").doc(studentDocId).set({
      classId: currentClassId,
      studentName: name,
      lastSeen: firebase.firestore.FieldValue.serverTimestamp(),
      studentUid: uid
    }, { merge: true }).catch(function (err) {
      console.error("Presence update failed:", err);
      // Stop retrying if the rules reject the write.
      if (err && err.code === "permission-denied" && presenceInterval) {
        clearInterval(presenceInterval);
        presenceInterval = null;
      }
    });
  }

  update(); // Immediate update
  presenceInterval = setInterval(update, 30000); // Every 30 seconds
}

function setQuickFeedback(text) {
  var area = $("feedbackComment");
  if (area.value) {
    area.value += " | " + text;
  } else {
    area.value = text;
  }
}

// ===== QR SCANNER =====
var scannerStarting = false;

function scannerErrorHint(err) {
  var name = (err && err.name) || "";
  var message = (err && err.message) || String(err || "");
  if (name === "NotAllowedError" || /permission|denied/i.test(message)) {
    return "Camera permission denied. Allow camera access for this site in your browser settings, then try again.";
  }
  if (name === "NotFoundError" || /no camera|not found/i.test(message)) {
    return "No camera found on this device. Join manually with the Class ID instead.";
  }
  if (name === "NotReadableError" || /in use|not readable/i.test(message)) {
    return "Camera is busy in another app. Close it and try again.";
  }
  if (name === "OverconstrainedError" || /overconstrained/i.test(name + message)) {
    return "This camera could not be started. Try again or join manually.";
  }
  return "Could not start camera: " + (message || "unknown error");
}

function toggleScanner() {
  if (scannerRunning || scannerStarting) {
    stopScanner();
    return;
  }

  var container = $("qrScannerContainer");
  var btn = $("scanToggleBtn");

  if (typeof Html5Qrcode === "undefined") {
    toast("QR scanner library did not load. Check your internet connection and refresh.", "error");
    return;
  }
  if (!window.isSecureContext) {
    toast("Camera needs HTTPS (or localhost). Open the site via https://", "error");
    return;
  }

  container.classList.remove("hidden");
  btn.textContent = "Stop Scanner";
  scannerStarting = true;

  var instance = new Html5Qrcode("qrReader");
  html5QrCode = instance;

  // Scale the scan box to the camera feed so small/low-res cameras don't fail.
  var config = {
    fps: 10,
    qrbox: function (viewfinderWidth, viewfinderHeight) {
      var minEdge = Math.min(viewfinderWidth, viewfinderHeight);
      var size = Math.max(150, Math.floor(minEdge * 0.7));
      return { width: size, height: size };
    }
  };

  function onSuccess(decodedText) {
    handleScannedQR(decodedText);
    stopScanner();
  }
  function onFailure() { /* ignore per-frame scan misses */ }
  function onStarted() {
    scannerStarting = false;
    scannerRunning = true;
    btn.textContent = "Stop Scanner";
  }

  instance.start({ facingMode: "environment" }, config, onSuccess, onFailure)
    .then(onStarted)
    .catch(function (err) {
      // Laptops and some phones only have a front camera: retry with it.
      console.warn("Back camera failed, retrying with front camera:", err);
      try { instance.clear(); } catch (e) { /* ignore */ }
      instance.start({ facingMode: "user" }, config, onSuccess, onFailure)
        .then(onStarted)
        .catch(function (err2) {
          console.error("QR scanner failed:", err2);
          toast(scannerErrorHint(err2), "error");
          stopScanner();
        });
    });
}

function stopScanner() {
  var container = $("qrScannerContainer");
  var btn = $("scanToggleBtn");

  var instance = html5QrCode;
  html5QrCode = null;
  scannerRunning = false;
  scannerStarting = false;

  container.classList.add("hidden");
  btn.textContent = "Open Scanner";

  if (instance) {
    instance.stop().then(function () {
      instance.clear();
    }).catch(function () {
      try { instance.clear(); } catch (e) { /* ignore */ }
    });
  }
}

function handleScannedQR(text) {
  var raw = (text || "").trim();
  if (!raw) return;

  // Try to parse as a URL with ?class=...&pass=...
  try {
    var url = new URL(raw);
    var classId = url.searchParams.get("class");
    var pass = url.searchParams.get("pass");
    if (classId) {
      $("joinId").value = classId.toUpperCase();
      if (pass) $("joinPassword").value = pass;
      toast("QR scanned! Enter your name and join.", "success");
      return;
    }
    toast("This QR code is not a DoubtBox invite link.", "error");
    return;
  } catch (e) {
    // Not a URL - try other formats
  }

  // Try CLASS:XXXXX | PASS:YYYYYY format (for local/file usage)
  var classMatch = raw.match(/CLASS:\s*([A-Z0-9]+)/i);
  var passMatch = raw.match(/PASS:\s*([A-Z0-9]+)/i);
  if (classMatch) {
    $("joinId").value = classMatch[1].toUpperCase();
    if (passMatch) $("joinPassword").value = passMatch[1];
    toast("QR scanned! Enter your name and join.", "success");
    return;
  }

  // Fallback: treat the whole text as class ID
  $("joinId").value = raw.toUpperCase();
  toast("QR scanned! Enter password and your name.", "success");
}

// ===== EVENT LISTENERS =====
document.addEventListener("DOMContentLoaded", function () {

  // Navigation
  $("logoBtn").addEventListener("click", goHome);
  $("backBtn").addEventListener("click", goHome);
  $("teacherCard").addEventListener("click", showTeacher);
  $("teacherBtn").addEventListener("click", function (e) { e.stopPropagation(); showTeacher(); });
  $("studentCard").addEventListener("click", showStudent);
  $("studentBtn").addEventListener("click", function (e) { e.stopPropagation(); showStudent(); });

  // Teacher: duration toggle
  $("durationSelect").addEventListener("change", toggleCustom);

  // Teacher: create class
  var genBtn = $("generateRoomBtn");
  if (genBtn) genBtn.addEventListener("click", function () { requireAuth(createClass); });

  var rejoinBtn = $("rejoinRoomBtn");
  if (rejoinBtn) rejoinBtn.addEventListener("click", function () { requireAuth(rejoinClassTeacher); });

  // Teacher: share buttons
  $("copyIdBtn").addEventListener("click", copyId);
  $("copyPassBtn").addEventListener("click", copyPass);
  $("copyLinkBtn").addEventListener("click", copyLink);
  $("whatsappBtn").addEventListener("click", shareWhatsApp);

  // Student: join form
  $("joinForm").addEventListener("submit", function (e) {
    e.preventDefault();
    requireAuth(function () { joinClass(e); });
  });

  // Student: QR scanner toggle
  $("scanToggleBtn").addEventListener("click", toggleScanner);

  // Student: send question
  $("sendQuestionBtn").addEventListener("click", sendQuestion);

  // Teacher: request feedback
  $("requestFeedbackBtn").addEventListener("click", requestFeedback);

  // Teacher: export feedback
  $("exportFeedbackBtn").addEventListener("click", exportFeedbackToCSV);

  // Teacher: export class report
  var exportReportBtn = $("exportReportBtn");
  if (exportReportBtn) exportReportBtn.addEventListener("click", exportClassReportToCSV);

  // Student: submit feedback
  $("submitFeedbackBtn").addEventListener("click", submitFeedback);

  // Student: feedback button toggle
  $("studentGiveFeedbackBtn").addEventListener("click", function() {
    var card = $("studentFeedback").querySelector(".glass-card");
    if (card) card.classList.remove("hidden");
    $("feedbackThanks").classList.add("hidden");
    showScreen("studentFeedback");
  });

  // Student: enter key to send
  $("questionInput").addEventListener("keydown", function (e) {
    if (e.key === "Enter") {
      e.preventDefault();
      sendQuestion();
    }
  });

  // URL params: auto-fill from invite link
  var params = new URLSearchParams(location.search);
  if (params.has("class")) {
    var classId = params.get("class").toUpperCase();
    var pass = params.has("pass") ? params.get("pass") : "";
    $("joinId").value = classId;
    if (pass) $("joinPassword").value = pass;
    showScreen("studentJoin");
    if (pass) {
      toast("Invite link detected! Enter your name and hit Join.", "success");
    }
  }

  // Back Button Logic
  window.onpopstate = function(event) {
    if (event.state && event.state.screen) {
      showScreen(event.state.screen, true);
    } else {
      showScreen("home", true);
    }
  };

  // State Persistence: sign in first, then try to auto-rejoin.
  ensureAuth().then(tryRestoreState).catch(function () { /* error already shown */ });
});

// ===== STATE PERSISTENCE =====
function saveState() {
  var state = {
    classId: currentClassId,
    password: currentPassword,
    role: userRole,
    name: $("joinName").value.trim()
  };
  localStorage.setItem("doubtbox_state", JSON.stringify(state));
}

function clearState() {
  localStorage.removeItem("doubtbox_state");
}

function tryRestoreState() {
  var saved = localStorage.getItem("doubtbox_state");
  if (!saved) return;
  try {
    var s = JSON.parse(saved);
    if (s.role === "teacher") {
      $("rejoinClassId").value = s.classId;
      $("rejoinPassword").value = s.password;
      // We don't auto-rejoin teacher because it's safer to ask for password again 
      // but we fill the fields.
    } else if (s.role === "student") {
      // An invite link that was just opened takes priority over the old session.
      var invite = new URLSearchParams(location.search).get("class");
      $("joinName").value = s.name || "";
      if (invite) return;
      $("joinId").value = s.classId;
      $("joinPassword").value = s.password;
      // Auto-join student if name is present
      if (s.name && s.classId && s.password) {
        joinClass();
      }
    }
  } catch(e) { console.error(e); }
}
