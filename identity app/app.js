// App State
let isAdmin = false;
let isMod = false;
let currentUser = null;
let currentProfile = null;
let allUsersCache = [];
let blockedUserIds = new Set();
let staffUserIds = new Set();
let lastGeneratedRecipe = null;
let isSubmittingRecipe = false;

// Limits & File Allowlist
const AI_MAX_WORDS = 50;
const TITLE_MAX_CHARS = 100;
const INGREDIENTS_MAX_CHARS = 1000;
const INSTRUCTIONS_MAX_CHARS = 1000;
const MAX_FILE_SIZE_MB = 10;
const MAX_FILE_SIZE_BYTES = MAX_FILE_SIZE_MB * 1024 * 1024;
const ALLOWED_MIME_TYPES = [
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "application/pdf"
];
const ALLOWED_EXTENSIONS = ["png", "jpg", "jpeg", "gif", "webp", "pdf"];

// Initialization
document.addEventListener("DOMContentLoaded", () => {
  setupEventListeners();
  setupInputCounters();
  checkInitialSession();
});

// File Validation Helper (blocks >10MB, SVG, HTML, etc.)
function validateRecipeFile(file) {
  if (!file) return { valid: true };

  if (file.size > MAX_FILE_SIZE_BYTES) {
    const sizeMB = (file.size / (1024 * 1024)).toFixed(1);
    return { valid: false, message: `File is too large (${sizeMB} MB). Maximum allowed size is ${MAX_FILE_SIZE_MB} MB.` };
  }

  const ext = (file.name.split('.').pop() || "").toLowerCase();
  const isAllowedExt = ALLOWED_EXTENSIONS.includes(ext);
  const isAllowedMime = ALLOWED_MIME_TYPES.includes(file.type);

  if (!isAllowedExt || !isAllowedMime) {
    return { valid: false, message: "Invalid file type. Only PNG, JPG, GIF, WebP images and PDFs are allowed (SVG and HTML are blocked)." };
  }

  return { valid: true };
}

// Setup Event Listeners
function setupEventListeners() {
  document.getElementById("btn-email-signup")?.addEventListener("click", () => {
    signUpWithEmail(document.getElementById("auth-email").value, document.getElementById("auth-password").value);
  });

  document.getElementById("btn-email-signin")?.addEventListener("click", () => {
    signInWithEmail(document.getElementById("auth-email").value, document.getElementById("auth-password").value);
  });

  document.getElementById("btn-github-auth")?.addEventListener("click", signInWithGitHub);

  document.getElementById("btn-signout")?.addEventListener("click", async () => {
    await supabaseClient.auth.signOut();
    location.reload();
  });

  document.getElementById("btn-save-username")?.addEventListener("click", handleSaveUsername);

  document.getElementById("ai-chef-form")?.addEventListener("submit", handleAskAIChef);

  document.getElementById("btn-use-ai-recipe")?.addEventListener("click", () => {
    if (!lastGeneratedRecipe) return;

    document.getElementById("recipe-title").value = (lastGeneratedRecipe.title || "").slice(0, TITLE_MAX_CHARS);
    document.getElementById("recipe-ingredients").value = (lastGeneratedRecipe.ingredients || "").slice(0, INGREDIENTS_MAX_CHARS);
    document.getElementById("recipe-instructions").value = (lastGeneratedRecipe.instructions || "").slice(0, INSTRUCTIONS_MAX_CHARS);

    updateAllCounters();
    document.getElementById("recipe-form")?.scrollIntoView({ behavior: "smooth", block: "center" });
  });

  // Immediately reject oversized or disallowed files (SVG, HTML, etc.) on selection
  document.getElementById("recipe-file")?.addEventListener("change", (e) => {
    const file = e.target.files[0];
    const check = validateRecipeFile(file);
    if (!check.valid) {
      alert(check.message);
      e.target.value = "";
    }
  });

  document.getElementById("recipe-form")?.addEventListener("submit", handleRecipeSubmit);

  // Admin Promote Moderator Handler
  document.getElementById("btn-add-mod")?.addEventListener("click", async () => {
    const modId = document.getElementById("mod-user-id").value.trim();
    if (!modId) return alert("Enter a User ID.");
    
    const { error } = await supabaseClient.from('moderators').insert([{ user_id: modId }]);
    if (error) alert("Error adding moderator: " + error.message);
    else {
      alert("Moderator added successfully!");
      document.getElementById("mod-user-id").value = "";
      fetchAllUsersForStaff();
    }
  });

  // Live User Search Input in Staff Sidebar
  document.getElementById("user-search-input")?.addEventListener("input", (e) => {
    renderStaffUserList(e.target.value.trim().toLowerCase());
  });
}

// ==========================================
// WORD & CHARACTER COUNTERS
// ==========================================
function countWords(text) {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

function updateAllCounters() {
  // 1. AI Prompt Word Counter
  const aiInput = document.getElementById("ai-prompt-input");
  const aiCounter = document.getElementById("ai-word-counter");
  const askBtn = document.getElementById("btn-ask-ai");
  if (aiInput && aiCounter) {
    const words = countWords(aiInput.value);
    aiCounter.textContent = `${words} / ${AI_MAX_WORDS} words`;
    if (words > AI_MAX_WORDS) {
      aiCounter.classList.add("text-red-400", "font-semibold");
      aiCounter.classList.remove("text-gray-400");
      if (askBtn) askBtn.disabled = true;
    } else {
      aiCounter.classList.remove("text-red-400", "font-semibold");
      aiCounter.classList.add("text-gray-400");
      if (askBtn) askBtn.disabled = false;
    }
  }

  // 2. Recipe Title Character Counter
  const titleInput = document.getElementById("recipe-title");
  const titleCounter = document.getElementById("title-char-counter");
  if (titleInput && titleCounter) {
    titleCounter.textContent = `${titleInput.value.length} / ${TITLE_MAX_CHARS}`;
  }

  // 3. Ingredients Character Counter
  const ingInput = document.getElementById("recipe-ingredients");
  const ingCounter = document.getElementById("ingredients-char-counter");
  if (ingInput && ingCounter) {
    ingCounter.textContent = `${ingInput.value.length} / ${INGREDIENTS_MAX_CHARS}`;
  }

  // 4. Instructions Character Counter
  const instInput = document.getElementById("recipe-instructions");
  const instCounter = document.getElementById("instructions-char-counter");
  if (instInput && instCounter) {
    instCounter.textContent = `${instInput.value.length} / ${INSTRUCTIONS_MAX_CHARS}`;
  }
}

function setupInputCounters() {
  ["ai-prompt-input", "recipe-title", "recipe-ingredients", "recipe-instructions"].forEach(id => {
    document.getElementById(id)?.addEventListener("input", updateAllCounters);
  });
  updateAllCounters();
}

// ==========================================
// AI SOUS-CHEF HANDLER
// ==========================================
async function handleAskAIChef(e) {
  e.preventDefault();
  const input = document.getElementById("ai-prompt-input");
  const btn = document.getElementById("btn-ask-ai");
  const responseBox = document.getElementById("ai-response-box");
  const replyText = document.getElementById("ai-reply-text");
  const previewBox = document.getElementById("ai-recipe-preview");

  const prompt = input.value.trim();
  if (!prompt) return;

  if (countWords(prompt) > AI_MAX_WORDS) {
    return alert(`Please keep your AI prompt under ${AI_MAX_WORDS} words.`);
  }

  btn.disabled = true;
  btn.textContent = "Cooking...";
  responseBox.classList.remove("hidden");
  previewBox.classList.add("hidden");
  replyText.textContent = "Thinking up something delicious...";

  try {
    const { data, error } = await supabaseClient.functions.invoke('swift-responder', {
      body: { prompt }
    });

    if (error) throw error;

    replyText.textContent = data.reply || "Here is what I came up with:";

    if (data.recipe) {
      lastGeneratedRecipe = data.recipe;
      document.getElementById("ai-preview-title").textContent = data.recipe.title;
      document.getElementById("ai-preview-ingredients").textContent = data.recipe.ingredients;
      document.getElementById("ai-preview-instructions").textContent = data.recipe.instructions;
      previewBox.classList.remove("hidden");
    } else {
      lastGeneratedRecipe = null;
    }
  } catch (err) {
    console.error("AI Chef Error:", err);
    replyText.textContent = "Oops! The AI kitchen is busy right now. Check the console for details.";
  } finally {
    btn.disabled = false;
    btn.textContent = "Ask AI";
    updateAllCounters();
  }
}

// Session Checks
async function checkInitialSession() {
  const { data: { session } } = await supabaseClient.auth.getSession();
  if (session?.user) {
    await handleUserSignedIn(session.user);
  } else {
    showAuthSection();
  }

  supabaseClient.auth.onAuthStateChange(async (event, session) => {
    if (event === 'SIGNED_IN' && session?.user) {
      await handleUserSignedIn(session.user);
    } else if (event === 'SIGNED_OUT') {
      showAuthSection();
    }
  });
}

// User Sign-in Logic & Role Resolution
async function handleUserSignedIn(user) {
  currentUser = user;

  const { data: profile } = await supabaseClient
    .from('profiles')
    .select('*')
    .eq('id', user.id)
    .maybeSingle();

  if (!profile) {
    showUsernameSetup();
    return;
  }

  currentProfile = profile;

  // Query role tables concurrently
  const [{ data: adminData }, { data: modData }] = await Promise.all([
    supabaseClient.from('admins').select('*').eq('user_id', user.id).maybeSingle(),
    supabaseClient.from('moderators').select('*').eq('user_id', user.id).maybeSingle()
  ]);

  isAdmin = !!adminData;
  isMod = !!modData || isAdmin;

  showVaultContent();
}

// Authentication Handlers
async function signUpWithEmail(email, password) {
  if (!email || !password) return alert("Please fill in all fields.");
  const { error } = await supabaseClient.auth.signUp({ email, password });
  if (error) alert("Sign up error: " + error.message);
  else alert("Sign up successful! Please log in.");
}

async function signInWithEmail(email, password) {
  if (!email || !password) return alert("Please fill in all fields.");
  const { error } = await supabaseClient.auth.signInWithPassword({ email, password });
  if (error) alert("Sign in error: " + error.message);
}

async function signInWithGitHub() {
  const targetUrl = 'https://ahmedm428-ux.github.io/ahmeds-emporium/identity%20app/';

  if (window.top !== window.self) {
    const { data, error } = await supabaseClient.auth.signInWithOAuth({
      provider: 'github',
      options: {
        redirectTo: targetUrl,
        skipBrowserRedirect: true
      }
    });
    if (data?.url) {
      window.top.location.href = data.url;
    }
    return;
  }

  const { error } = await supabaseClient.auth.signInWithOAuth({
    provider: 'github',
    options: {
      redirectTo: targetUrl
    }
  });
  if (error) alert("GitHub auth error: " + error.message);
}

// Profile Handling
async function handleSaveUsername() {
  const username = document.getElementById("username-input").value.trim();
  if (!username) return alert("Username required.");

  const { error } = await supabaseClient
    .from('profiles')
    .insert([{ id: currentUser.id, username }]);

  if (error) {
    alert("Error saving profile: " + error.message);
  } else {
    handleUserSignedIn(currentUser);
  }
}

// Recipe Management & Media Upload
async function handleRecipeSubmit(e) {
  e.preventDefault();
  if (isSubmittingRecipe) return;

  const title = document.getElementById("recipe-title").value.trim();
  const ingredients = document.getElementById("recipe-ingredients").value.trim();
  const instructions = document.getElementById("recipe-instructions").value.trim();
  const fileInput = document.getElementById("recipe-file");
  const file = fileInput?.files[0];

  if (title.length > TITLE_MAX_CHARS || ingredients.length > INGREDIENTS_MAX_CHARS || instructions.length > INSTRUCTIONS_MAX_CHARS) {
    return alert("Please stay within the character limits (Title: 100, Ingredients: 1000, Instructions: 1000).");
  }

  const fileCheck = validateRecipeFile(file);
  if (!fileCheck.valid) {
    if (fileInput) fileInput.value = "";
    return alert(fileCheck.message);
  }

  const submitBtn = e.target.querySelector('button[type="submit"]');
  isSubmittingRecipe = true;
  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.textContent = "Saving...";
    submitBtn.classList.add("opacity-60", "cursor-not-allowed");
  }

  try {
    let mediaUrl = null;
    let fileType = null;

    if (file) {
      const fileExt = file.name.split('.').pop().toLowerCase();
      const filePath = `${currentUser.id}/${Date.now()}.${fileExt}`;
      
      const { error: uploadError } = await supabaseClient.storage
        .from('recipe-media')
        .upload(filePath, file);

      if (uploadError) {
        alert("Error uploading file: " + uploadError.message);
        return;
      }

      const { data: publicUrlData } = supabaseClient.storage
        .from('recipe-media')
        .getPublicUrl(filePath);

      mediaUrl = publicUrlData.publicUrl;
      fileType = file.type.includes('pdf') ? 'pdf' : 'image';
    }

    const { error } = await supabaseClient.from('recipes').insert([{
      title,
      ingredients,
      instructions,
      media_url: mediaUrl,
      file_type: fileType,
      user_id: currentUser.id,
      is_hidden: false
    }]);

    if (error) {
      alert("Error adding recipe: " + error.message);
    } else {
      document.getElementById("recipe-form").reset();
      updateAllCounters();
      fetchVaultRecipes();
    }
  } finally {
    isSubmittingRecipe = false;
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = "Save Recipe";
      submitBtn.classList.remove("opacity-60", "cursor-not-allowed");
    }
  }
}

async function fetchVaultRecipes() {
  const [
    { data: recipes, error },
    { data: allRatings },
    { data: allComments },
    { data: blocks },
    { data: admins },
    { data: mods }
  ] = await Promise.all([
    supabaseClient.from('recipes').select('*, profiles(username)').order('created_at', { ascending: false }),
    supabaseClient.from('recipe_ratings').select('recipe_id, user_id, rating'),
    supabaseClient.from('recipe_comments').select('*, profiles(username)').order('created_at', { ascending: true }),
    currentUser ? supabaseClient.from('blocked_users').select('blocked_id').eq('blocker_id', currentUser.id) : { data: [] },
    supabaseClient.from('admins').select('user_id'),
    supabaseClient.from('moderators').select('user_id')
  ]);

  if (error) return console.error("Error fetching recipes:", error);

  blockedUserIds = new Set((blocks || []).map(b => b.blocked_id));
  staffUserIds = new Set([
    ...(admins || []).map(a => a.user_id),
    ...(mods || []).map(m => m.user_id)
  ]);

  const container = document.getElementById("recipe-list");
  
  const visibleRecipes = recipes.filter(r => !r.is_hidden || isMod || (currentUser && r.user_id === currentUser.id));

  if (!visibleRecipes || visibleRecipes.length === 0) {
    container.innerHTML = `<p class="text-xs text-gray-500">No recipes found yet.</p>`;
    return;
  }

  container.innerHTML = visibleRecipes.map(r => {
    const isAuthorSelf = currentUser && r.user_id === currentUser.id;
    const isAuthorStaff = staffUserIds.has(r.user_id);
    const isAuthorBlocked = blockedUserIds.has(r.user_id);
    const safeRecipeId = escapeHtml(r.id);
    const safeUserId = escapeHtml(r.user_id);
    const safeUsername = escapeHtml(r.profiles?.username || 'Anonymous');

    // --- Ratings Calculation ---
    const recipeRatings = (allRatings || []).filter(rt => rt.recipe_id === r.id);
    const ratingCount = recipeRatings.length;
    const avgRating = ratingCount > 0
      ? (recipeRatings.reduce((sum, rt) => sum + rt.rating, 0) / ratingCount).toFixed(1)
      : null;
    const userRatingObj = currentUser ? recipeRatings.find(rt => rt.user_id === currentUser.id) : null;
    const userRating = userRatingObj ? userRatingObj.rating : 0;

    const starButtonsHtml = [1, 2, 3, 4, 5].map(star => {
      const isFilled = star <= userRating;
      return `<button type="button" onclick="rateRecipe('${safeRecipeId}', ${star})" title="Rate ${star} star${star > 1 ? 's' : ''}" class="text-base sm:text-sm leading-none transition transform hover:scale-110 ${isFilled ? 'text-amber-400' : 'text-gray-600 hover:text-amber-300'}">★</button>`;
    }).join('');

    const ratingBarHtml = `
      <div class="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-gray-800/80">
        <div class="flex items-center gap-1.5 text-xs">
          <span class="text-amber-400 font-bold">★ ${avgRating ? avgRating : 'No ratings'}</span>
          <span class="text-gray-500">${ratingCount > 0 ? `(${ratingCount})` : ''}</span>
        </div>
        ${currentUser ? `
          <div class="flex items-center gap-1">
            <span class="text-[11px] text-gray-400 mr-1">${userRating ? 'Your rating:' : 'Rate:'}</span>
            ${starButtonsHtml}
          </div>
        ` : ''}
      </div>
    `;

    // --- Comments Section ---
    const recipeComments = (allComments || []).filter(c => c.recipe_id === r.id);
    const commentsListHtml = recipeComments.length > 0
      ? recipeComments.map(c => {
          const canDeleteComment = (currentUser && c.user_id === currentUser.id) || isMod;
          return `
            <div class="bg-gray-950/70 border border-gray-800/80 rounded-lg px-2.5 py-2 flex justify-between items-start gap-2">
              <div class="min-w-0 flex-1">
                <p class="text-[11px] font-semibold text-amber-500/90 truncate">${escapeHtml(c.profiles?.username || 'Anonymous')}</p>
                <p class="text-xs text-gray-300 break-words mt-0.5">${escapeHtml(c.content)}</p>
              </div>
              ${canDeleteComment ? `<button type="button" onclick="deleteComment('${escapeHtml(c.id)}')" class="text-[11px] text-gray-500 hover:text-red-400 shrink-0 px-1" title="Delete comment">&times;</button>` : ''}
            </div>
          `;
        }).join('')
      : `<p class="text-[11px] text-gray-500">No comments yet.</p>`;

    const commentFormHtml = currentUser ? `
      <form onsubmit="submitComment(event, '${safeRecipeId}')" class="flex gap-2 pt-1">
        <input id="comment-input-${safeRecipeId}" type="text" placeholder="Write a comment..." required class="flex-1 bg-gray-950 border border-gray-800 rounded-lg px-2.5 py-1.5 text-base sm:text-xs text-gray-200 focus:outline-none focus:border-amber-500" />
        <button type="submit" class="bg-gray-800 hover:bg-gray-700 active:bg-gray-600 text-amber-500 font-semibold px-3 py-1.5 rounded-lg text-xs transition shrink-0">Post</button>
      </form>
    ` : '';

    const commentsSectionHtml = `
      <div class="pt-2 border-t border-gray-800/80 space-y-2">
        <p class="text-xs font-semibold text-gray-300">💬 Comments (${recipeComments.length})</p>
        <div class="space-y-1.5 max-h-40 overflow-y-auto pr-0.5">
          ${commentsListHtml}
        </div>
        ${commentFormHtml}
      </div>
    `;

    // --- Attachments & Action Buttons ---
    let attachmentHtml = '';
    const safeMediaUrl = (r.media_url && /^https?:\/\//i.test(r.media_url)) ? escapeHtml(r.media_url) : '';
    if (safeMediaUrl) {
      if (r.file_type === 'pdf') {
        attachmentHtml = `<a href="${safeMediaUrl}" target="_blank" rel="noopener noreferrer" class="inline-block mt-2 text-xs text-amber-500 underline font-semibold">📄 View Attached PDF</a>`;
      } else {
        attachmentHtml = `<img src="${safeMediaUrl}" alt="${escapeHtml(r.title)}" class="mt-2 rounded border border-gray-800 max-h-48 w-full object-cover" />`;
      }
    }

    const canDelete = isAuthorSelf || isMod;

    let blockBtnHtml = '';
    if (currentUser && !isAuthorSelf && !isAuthorStaff) {
      if (isAuthorBlocked) {
        blockBtnHtml = `<button type="button" onclick="unblockUser('${safeUserId}', '${safeUsername}')" class="text-xs bg-gray-800 hover:bg-gray-700 text-gray-300 border border-gray-700 px-2 py-1 rounded transition">Unblock</button>`;
      } else {
        blockBtnHtml = `<button type="button" onclick="blockUser('${safeUserId}', '${safeUsername}')" class="text-xs bg-gray-800 hover:bg-red-500/20 text-gray-400 hover:text-red-400 border border-gray-700 px-2 py-1 rounded transition">Block</button>`;
      }
    }

    const hideBtnHtml = isMod
      ? `<button type="button" onclick="toggleHideRecipe('${safeRecipeId}', ${!r.is_hidden})" class="text-xs bg-amber-500/10 hover:bg-amber-500/20 text-amber-400 border border-amber-500/30 px-2 py-1 rounded transition">${r.is_hidden ? 'Unhide' : 'Hide'}</button>`
      : '';

    const deleteBtnHtml = canDelete
      ? `<button type="button" onclick="deleteRecipe('${safeRecipeId}', '${safeMediaUrl}')" class="text-xs bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/30 px-2 py-1 rounded transition">Delete</button>`
      : '';

    const hiddenBadge = r.is_hidden
      ? `<span class="inline-block bg-red-500/20 text-red-400 border border-red-500/30 text-[10px] font-bold px-2 py-0.5 rounded uppercase">Hidden from public</span>`
      : '';

    const blockedBannerHtml = isAuthorBlocked ? `
      <div id="blocked-placeholder-${safeRecipeId}" class="flex flex-col items-center justify-center text-center py-6 px-4 space-y-3">
        <p class="text-xs text-gray-400">🚫 You have blocked this user's post.</p>
        <div class="flex items-center space-x-2">
          <button type="button" onclick="revealBlockedPost('${safeRecipeId}')" class="text-xs bg-gray-800 hover:bg-gray-700 text-amber-500 border border-gray-700 px-3 py-1.5 rounded font-medium transition">
            Click here to see their post
          </button>
          <button type="button" onclick="unblockUser('${safeUserId}', '${safeUsername}')" class="text-xs text-gray-500 hover:text-gray-300 underline px-2 py-1">
            Unblock user
          </button>
        </div>
      </div>
    ` : '';

    const recipeBodyHtml = `
      <div id="recipe-body-${safeRecipeId}" class="${isAuthorBlocked ? 'hidden' : ''} space-y-2.5">
        <div class="flex flex-wrap justify-between items-start gap-2">
          <div class="min-w-0 flex-1">
            ${hiddenBadge}
            <h3 class="font-bold text-amber-500 break-words">${escapeHtml(r.title)}</h3>
            <p class="text-xs text-gray-400 truncate">By ${safeUsername}</p>
          </div>
          <div class="flex flex-wrap items-center gap-1.5 shrink-0">
            ${blockBtnHtml}
            ${hideBtnHtml}
            ${deleteBtnHtml}
          </div>
        </div>
        <div class="text-xs text-gray-300">
          <strong>Ingredients:</strong> <pre class="font-sans whitespace-pre-wrap text-gray-400">${escapeHtml(r.ingredients)}</pre>
        </div>
        <div class="text-xs text-gray-300">
          <strong>Instructions:</strong> <p class="text-gray-400 whitespace-pre-wrap">${escapeHtml(r.instructions)}</p>
        </div>
        ${attachmentHtml}
        ${ratingBarHtml}
        ${commentsSectionHtml}
      </div>
    `;

    return `
      <div class="bg-gray-900 border ${r.is_hidden ? 'border-red-500/40 opacity-75' : 'border-gray-800'} p-4 rounded-xl">
        ${blockedBannerHtml}
        ${recipeBodyHtml}
      </div>
    `;
  }).join('');
}

function revealBlockedPost(recipeId) {
  document.getElementById(`blocked-placeholder-${recipeId}`)?.classList.add("hidden");
  document.getElementById(`recipe-body-${recipeId}`)?.classList.remove("hidden");
}

async function blockUser(targetUserId, username) {
  if (staffUserIds.has(targetUserId)) {
    return alert("You cannot block an Admin or Moderator.");
  }

  if (!confirm(`Are you sure you want to block ${username}? Their posts will be hidden unless you click to view them.`)) return;

  const { error } = await supabaseClient
    .from('blocked_users')
    .insert([{ blocker_id: currentUser.id, blocked_id: targetUserId }]);

  if (error) {
    alert("Error blocking user: " + error.message);
  } else {
    fetchVaultRecipes();
  }
}

async function unblockUser(targetUserId, username) {
  if (!confirm(`Unblock ${username}?`)) return;

  const { error } = await supabaseClient
    .from('blocked_users')
    .delete()
    .eq('blocker_id', currentUser.id)
    .eq('blocked_id', targetUserId);

  if (error) {
    alert("Error unblocking user: " + error.message);
  } else {
    fetchVaultRecipes();
  }
}

async function toggleHideRecipe(recipeId, hideState) {
  const actionText = hideState ? "hide" : "unhide";
  if (!confirm(`Are you sure you want to ${actionText} this post?`)) return;

  const { error } = await supabaseClient
    .from('recipes')
    .update({ is_hidden: hideState })
    .eq('id', recipeId);

  if (error) {
    alert(`Error updating post visibility: ` + error.message);
  } else {
    fetchVaultRecipes();
  }
}

async function deleteRecipe(recipeId, mediaUrl) {
  if (!confirm("Are you sure you want to delete this recipe? This action cannot be undone.")) return;

  if (mediaUrl && mediaUrl.includes('/recipe-media/')) {
    const filePath = mediaUrl.split('/recipe-media/')[1];
    if (filePath) {
      await supabaseClient.storage.from('recipe-media').remove([filePath]);
    }
  }

  const { error } = await supabaseClient
    .from('recipes')
    .delete()
    .eq('id', recipeId);

  if (error) {
    alert("Error deleting recipe: " + error.message);
  } else {
    fetchVaultRecipes();
  }
}

// ==========================================
// USER INBOX / STAFF MESSAGES
// ==========================================
async function fetchUserMessages() {
  const { data: messages, error } = await supabaseClient
    .from('messages')
    .select('*, sender:profiles!messages_sender_id_fkey(username)')
    .eq('recipient_id', currentUser.id)
    .order('created_at', { ascending: false });

  const section = document.getElementById("user-messages-section");
  const list = document.getElementById("user-messages-list");

  if (error || !messages || messages.length === 0) {
    section.classList.add("hidden");
    return;
  }

  section.classList.remove("hidden");
  list.innerHTML = messages.map(m => `
    <div class="bg-gray-900/90 border border-blue-500/30 rounded-lg p-3 flex justify-between items-start gap-3">
      <div class="space-y-1">
        <p class="text-xs font-semibold text-blue-400">From Staff (${escapeHtml(m.sender?.username || 'Moderator')}):</p>
        <p class="text-xs text-gray-200">${escapeHtml(m.content)}</p>
      </div>
      <button type="button" onclick="dismissMessage('${escapeHtml(m.id)}')" class="text-[11px] bg-gray-800 hover:bg-gray-700 text-gray-300 px-2 py-1 rounded shrink-0">Dismiss</button>
    </div>
  `).join('');
}

async function dismissMessage(messageId) {
  const { error } = await supabaseClient
    .from('messages')
    .delete()
    .eq('id', messageId);

  if (!error) fetchUserMessages();
}

// ==========================================
// STAFF SIDEBAR: USER DIRECTORY & ACTIONS
// ==========================================
async function fetchAllUsersForStaff() {
  if (!isMod) return;

  const [{ data: profiles }, { data: admins }, { data: mods }] = await Promise.all([
    supabaseClient.from('profiles').select('*').order('username', { ascending: true }),
    supabaseClient.from('admins').select('user_id'),
    supabaseClient.from('moderators').select('user_id')
  ]);

  const adminSet = new Set((admins || []).map(a => a.user_id));
  const modSet = new Set((mods || []).map(m => m.user_id));

  allUsersCache = (profiles || []).map(p => ({
    ...p,
    isAdmin: adminSet.has(p.id),
    isMod: modSet.has(p.id)
  }));

  const searchVal = document.getElementById("user-search-input")?.value.trim().toLowerCase() || "";
  renderStaffUserList(searchVal);
}

function renderStaffUserList(searchQuery = "") {
  const listContainer = document.getElementById("staff-user-list");
  if (!listContainer) return;

  const filtered = allUsersCache.filter(u =>
    (u.username && u.username.toLowerCase().includes(searchQuery)) ||
    u.id.toLowerCase().includes(searchQuery)
  );

  if (filtered.length === 0) {
    listContainer.innerHTML = `<p class="text-xs text-gray-500 text-center py-4">No matching users found.</p>`;
    return;
  }

  listContainer.innerHTML = filtered.map(u => {
    let roleBadge = `<span class="text-[10px] bg-gray-800 text-gray-400 px-1.5 py-0.5 rounded">Member</span>`;
    if (u.isAdmin) roleBadge = `<span class="text-[10px] bg-amber-500/20 text-amber-400 border border-amber-500/30 px-1.5 py-0.5 rounded font-bold">Admin</span>`;
    else if (u.isMod) roleBadge = `<span class="text-[10px] bg-purple-500/20 text-purple-400 border border-purple-500/30 px-1.5 py-0.5 rounded font-bold">Mod</span>`;

    const isSelf = currentUser && u.id === currentUser.id;
    const safeUName = escapeHtml(u.username || 'User');
    const safeUId = escapeHtml(u.id);

    const removeModBtn = (isAdmin && u.isMod && !u.isAdmin)
      ? `<button type="button" onclick="removeModerator('${safeUId}', '${safeUName}')" class="text-[11px] bg-purple-500/10 hover:bg-purple-500/20 text-purple-300 border border-purple-500/30 px-2 py-1 rounded transition">Remove Mod</button>`
      : '';

    const actionButtons = (!isSelf && !u.isAdmin) ? `
      <div class="flex flex-wrap gap-1.5 pt-2 border-t border-gray-800">
        <button type="button" onclick="messageUser('${safeUId}', '${safeUName}')" class="text-[11px] bg-blue-500/10 hover:bg-blue-500/20 text-blue-400 border border-blue-500/30 px-2 py-1 rounded transition">Message</button>
        <button type="button" onclick="deleteUserFiles('${safeUId}', '${safeUName}')" class="text-[11px] bg-amber-500/10 hover:bg-amber-500/20 text-amber-400 border border-amber-500/30 px-2 py-1 rounded transition">Delete Files</button>
        ${removeModBtn}
        <button type="button" onclick="deleteUserAccount('${safeUId}', '${safeUName}')" class="text-[11px] bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/30 px-2 py-1 rounded transition">Delete User</button>
      </div>
    ` : `<p class="text-[10px] text-gray-500 pt-1">${isSelf ? '(You)' : 'Protected Admin'}</p>`;

    return `
      <div class="bg-gray-950 border border-gray-800 rounded-lg p-3 space-y-1.5">
        <div class="flex justify-between items-center">
          <span class="text-xs font-bold text-gray-200 truncate">${safeUName}</span>
          ${roleBadge}
        </div>
        <p class="text-[10px] text-gray-500 font-mono truncate" title="${safeUId}">${safeUId}</p>
        ${actionButtons}
      </div>
    `;
  }).join('');
}

async function messageUser(targetUserId, username) {
  const msg = prompt(`Send a behavior / moderation message to ${username}:`);
  if (!msg || !msg.trim()) return;

  const { error } = await supabaseClient.from('messages').insert([{
    sender_id: currentUser.id,
    recipient_id: targetUserId,
    content: msg.trim()
  }]);

  if (error) {
    alert("Error sending message: " + error.message);
  } else {
    alert(`Message sent to ${username}!`);
  }
}

async function deleteUserFiles(targetUserId, username) {
  if (!confirm(`Are you sure you want to delete ALL uploaded files belonging to ${username}?`)) return;

  const { data: files, error: listError } = await supabaseClient.storage
    .from('recipe-media')
    .list(targetUserId);

  if (listError) {
    return alert("Error finding user files: " + listError.message);
  }

  if (files && files.length > 0) {
    const filePaths = files.map(f => `${targetUserId}/${f.name}`);
    const { error: removeError } = await supabaseClient.storage
      .from('recipe-media')
      .remove(filePaths);

    if (removeError) {
      return alert("Error deleting files from storage: " + removeError.message);
    }
  }

  await supabaseClient
    .from('recipes')
    .update({ media_url: null, file_type: null })
    .eq('user_id', targetUserId);

  alert(`All files for ${username} have been deleted.`);
  fetchVaultRecipes();
}

async function removeModerator(targetUserId, username) {
  if (!isAdmin) return alert("Only Admins can remove moderators.");
  if (!confirm(`Are you sure you want to remove ${username} as a Moderator?`)) return;

  const { error } = await supabaseClient
    .from('moderators')
    .delete()
    .eq('user_id', targetUserId);

  if (error) {
    alert("Error removing moderator: " + error.message);
  } else {
    alert(`${username} is no longer a moderator.`);
    fetchAllUsersForStaff();
  }
}

async function deleteUserAccount(targetUserId, username) {
  if (!confirm(`Are you sure you want to permanently delete ${username}'s account, profile, files, and all their recipes?`)) return;

  const { data: files } = await supabaseClient.storage.from('recipe-media').list(targetUserId);
  if (files && files.length > 0) {
    const filePaths = files.map(f => `${targetUserId}/${f.name}`);
    await supabaseClient.storage.from('recipe-media').remove(filePaths);
  }

  await supabaseClient.from('moderators').delete().eq('user_id', targetUserId);

  const { error } = await supabaseClient
    .from('profiles')
    .delete()
    .eq('id', targetUserId);

  if (error) {
    alert("Error deleting user account: " + error.message);
  } else {
    alert(`${username}'s account and content have been deleted.`);
    fetchAllUsersForStaff();
    fetchVaultRecipes();
  }
}

// UI Navigation Toggles
function showAuthSection() {
  document.getElementById("auth-section").classList.remove("hidden");
  document.getElementById("username-setup-section").classList.add("hidden");
  document.getElementById("vault-content").classList.add("hidden");
  document.getElementById("nav-user-area").classList.add("hidden");
}

function showUsernameSetup() {
  document.getElementById("auth-section").classList.add("hidden");
  document.getElementById("username-setup-section").classList.remove("hidden");
  document.getElementById("vault-content").classList.add("hidden");
  document.getElementById("nav-user-area").classList.add("hidden");
}

function showVaultContent() {
  document.getElementById("auth-section").classList.add("hidden");
  document.getElementById("username-setup-section").classList.add("hidden");
  document.getElementById("vault-content").classList.remove("hidden");
  document.getElementById("nav-user-area").classList.remove("hidden");

  document.getElementById("user-display").textContent = currentProfile.username;

  const mainCol = document.getElementById("main-feed-column");
  const sidebar = document.getElementById("staff-user-sidebar");

  if (isMod) {
    document.getElementById("admin-panel")?.classList.remove("hidden");
    sidebar?.classList.remove("hidden");
    mainCol?.classList.remove("lg:col-span-3");
    mainCol?.classList.add("lg:col-span-2");

    document.getElementById("staff-role-badge").textContent = isAdmin ? "ADMIN" : "MODERATOR";

    if (isAdmin) {
      document.getElementById("admin-only-controls")?.classList.remove("hidden");
    } else {
      document.getElementById("admin-only-controls")?.classList.add("hidden");
    }

    fetchAllUsersForStaff();
  } else {
    // Completely remove admin/staff HTML from the DOM for normal users
    document.getElementById("admin-panel")?.remove();
    document.getElementById("staff-user-sidebar")?.remove();
    mainCol?.classList.remove("lg:col-span-2");
    mainCol?.classList.add("lg:col-span-3");
  }

  fetchUserMessages();
  fetchVaultRecipes();
}

// ==========================================
// LEGAL MODAL (PRIVACY POLICY & TERMS)
// ==========================================
function openLegalModal(tab = 'privacy') {
  const modal = document.getElementById("legal-modal");
  if (!modal) return;
  modal.classList.remove("hidden");
  switchLegalTab(tab);
}

function closeLegalModal() {
  document.getElementById("legal-modal")?.classList.add("hidden");
}

function closeLegalModalOnBackdrop(event) {
  if (event.target.id === "legal-modal") {
    closeLegalModal();
  }
}

function switchLegalTab(tab) {
  const privacyContent = document.getElementById("content-privacy");
  const termsContent = document.getElementById("content-terms");
  const tabPrivacy = document.getElementById("tab-privacy");
  const tabTerms = document.getElementById("tab-terms");

  if (tab === 'terms') {
    privacyContent?.classList.add("hidden");
    termsContent?.classList.remove("hidden");

    tabTerms.className = "px-3 py-1.5 rounded-lg text-xs font-bold bg-amber-500 text-gray-950 transition";
    tabPrivacy.className = "px-3 py-1.5 rounded-lg text-xs font-bold bg-gray-800 text-gray-300 hover:bg-gray-700 transition";
  } else {
    termsContent?.classList.add("hidden");
    privacyContent?.classList.remove("hidden");

    tabPrivacy.className = "px-3 py-1.5 rounded-lg text-xs font-bold bg-amber-500 text-gray-950 transition";
    tabTerms.className = "px-3 py-1.5 rounded-lg text-xs font-bold bg-gray-800 text-gray-300 hover:bg-gray-700 transition";
  }
}

function toggleMobileUserDirectory() {
  const body = document.getElementById("staff-user-dir-body");
  const btn = document.getElementById("btn-toggle-user-dir");
  if (!body || !btn) return;

  const isHidden = body.classList.toggle("hidden");
  btn.textContent = isHidden ? "Show" : "Hide";
}

// ==========================================
// SELF-SERVICE ACCOUNT DELETION
// ==========================================
async function deleteOwnAccount() {
  if (!currentUser) return;

  const confirmed = confirm(
    "Are you sure you want to permanently delete your account?\n\nAll of your recipes, uploaded files, and profile data will be erased forever. This cannot be undone."
  );
  if (!confirmed) return;

  const btn = document.getElementById("btn-delete-own-account");
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Deleting...";
  }

  try {
    const { data: userRecipes } = await supabaseClient
      .from('recipes')
      .select('media_url')
      .eq('user_id', currentUser.id);

    if (userRecipes && userRecipes.length > 0) {
      const filePaths = userRecipes
        .map(r => r.media_url)
        .filter(Boolean)
        .map(url => {
          const parts = url.split('/recipe-media/');
          return parts.length > 1 ? decodeURIComponent(parts[1]) : null;
        })
        .filter(Boolean);

      if (filePaths.length > 0) {
        await supabaseClient.storage.from('recipe-media').remove(filePaths);
      }
    }

    const { error } = await supabaseClient.rpc('delete_own_account');
    if (error) throw error;

    await supabaseClient.auth.signOut();
    alert("Your account and all associated data have been permanently deleted.");
    window.location.reload();
  } catch (err) {
    console.error("Error deleting account:", err);
    alert("Could not delete account: " + (err.message || "Unknown error"));
    if (btn) {
      btn.disabled = false;
      btn.textContent = "Delete Account";
    }
  }
}

// ==========================================
// RATINGS & COMMENTS
// ==========================================
function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

async function rateRecipe(recipeId, ratingValue) {
  if (!currentUser) return alert("Please sign in to rate recipes.");

  const { error } = await supabaseClient
    .from('recipe_ratings')
    .upsert(
      { recipe_id: recipeId, user_id: currentUser.id, rating: ratingValue },
      { onConflict: 'recipe_id,user_id' }
    );

  if (error) {
    alert("Error saving rating: " + error.message);
  } else {
    fetchVaultRecipes();
  }
}

async function submitComment(event, recipeId) {
  event.preventDefault();
  if (!currentUser) return alert("Please sign in to comment.");

  const input = document.getElementById(`comment-input-${recipeId}`);
  const content = input?.value.trim();
  if (!content) return;

  input.disabled = true;

  const { error } = await supabaseClient
    .from('recipe_comments')
    .insert([{ recipe_id: recipeId, user_id: currentUser.id, content }]);

  if (error) {
    alert("Error posting comment: " + error.message);
    input.disabled = false;
  } else {
    input.value = "";
    fetchVaultRecipes();
  }
}

async function deleteComment(commentId) {
  if (!confirm("Delete this comment?")) return;

  const { error } = await supabaseClient
    .from('recipe_comments')
    .delete()
    .eq('id', commentId);

  if (error) {
    alert("Error deleting comment: " + error.message);
  } else {
    fetchVaultRecipes();
  }
}