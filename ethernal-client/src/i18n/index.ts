export type Language = 'en' | 'es';

export interface Translations {
  // App general
  app: {
    title: string;
    subtitle: string;
    loading: string;
    initializing: string;
    checkingUpdates: string;
    error: string;
    success: string;
    cancel: string;
    save: string;
    delete: string;
    edit: string;
    create: string;
    refresh: string;
    search: string;
    back: string;
    close: string;
    autoUnbanTitle: string;
    autoUnbanSuccess: string;
    processing: string;
    roleUpdatedTitle: string;
    roleUpdatedText: string;
  };

  // Navigation
  nav: {
    home: string;
    instances: string;
    skins: string;
    settings: string;
    userManagement: string;
    backToInstances: string;
    store: string;
    users: string;
  };

  // Authentication
  auth: {
    login: string;
    logout: string;
    loginWithMicrosoft: string;
    opening: string;
    code: string;
    url: string;
    ready: string;
    please: string;
    logIn: string;
    withYourAccount: string;
    slideshow_tagline: string;
    slideshow_title: string;
    slideshow_description: string;
    welcomeBack: string;
    continueWithMicrosoftAccount: string;
    needHelpSigningIn: string;
    enterYourCode: string;
    openLinkToComplete: string;
    clickToCopy: string;
    iveEnteredTheCode: string;
    waitingForSignIn: string;
    back: string;
  };

  // Instances
  instances: {
    createInstance: string;
    title: string;
    subtitle: string;
    searchingInstances: string;
    loadingInstances: string;
    noInstances: string;
    noInstancesDescription: string;
    searchPlaceholder: string;
    refreshInstances: string;
    all: string;
    whitelistedOnly: string;
    notWhitelisted: string;
  };

  // Instance List
  instanceList: {
    downloading: string;
    loading: string;
    play: string;
    viewFolder: string;
    manageMods: string;
    updateConfig: string;
    edit: string;
    delete: string;
    noInstancesFound: string;
    noInstancesFoundDescription: string;
    useSearchBar: string;
    editInstance: string;
    instanceName: string;
    instanceNamePlaceholder: string;
    minecraftVersion: string;
    minecraftVersionPlaceholder: string;
    useFabric: string;
    imageUrl: string;
    imageUrlPlaceholder: string;
    visibility: string;
    publicOption: string;
    whitelistOption: string;
    whitelistUsernames: string;
    whitelistUsernamesPlaceholder: string;
    cancel: string;
    save: string;
    addMods: string;
    searchModsPlaceholder: string;
    searching: string;
    search: string;
    downloads: string;
    followers: string;
    gameVersions: string;
    add: string;
    noModsFound: string;
    noModsFoundDescription: string;
    searchModrinthMods: string;
    searchModrinthDescription: string;
    manageModsTitle: string;
    currentMods: string;
    jar: string;
    path: string;
    size: string;
    modified: string;
    remove: string;
    more: string;
    otherMods: string;
    noModsInInstance: string;
    noModsInInstanceDescription: string;
    addModsTitle: string;
    uploadJarFiles: string;
    filesSelected: string;
    uploadMods: string;
    searchModrinth: string;
    searchModrinthDescription2: string;
    searchModsButton: string;
    information: string;
    modsAutoInstall: string;
    onlyJarFiles: string;
    modrinthCompatible: string;
    minecraftVersionInfo: string;
    fabricLoader: string;
    updateConfigTitle: string;
    selectedInstance: string;
    name: string;
    id: string;
    version: string;
    loader: string;
    importantWarning: string;
    warningDescription: string;
    warningPoint1: string;
    warningPoint2: string;
    warningPoint3: string;
    selectZipFile: string;
    fileSelected: string;
    zipFormat: string;
    zipFormatDescription: string;
    zipFormatPoint1: string;
    zipFormatPoint2: string;
    zipFormatPoint3: string;
    updating: string;
    updateConfigButton: string;
    pleaseSelectValidZip: string;
    configUpdatedSuccessfully: string;
    errorUpdatingConfig: string;
    errorUnknown: string;
    deleteModConfirm: string;
    modDeletedSuccessfully: string;
    errorDeletingMod: string;
    modsUploadedSuccessfully: string;
    errorUploadingMods: string;
    modDownloadedSuccessfully: string;
    errorDownloadingMod: string;
    deleteInstanceConfirm: string;
    deleteInstanceTitle: string;
    deleteInstanceWarning: string;
    startingDownload: string;
    downloadingAssetsFirstTime: string;
    loadingInstance: string;
    verifyingInstance: string;
    loadingConfiguration: string;
    preparingFiles: string;
    verifyingAssets: string;
    checkingAvailableMods: string;
    preparingMods: string;
    verifyingServer: string;
    serverAvailable: string;
    serverProblems: string;
    serverUnavailable: string;
    startingModDownload: string;
    loadingMods: string;
    modsDownloadedCorrectly: string;
    tryingAlternativeMethod: string;
    modsDownloadedAlternative: string;
    errorInvalidParams: string;
    errorInstanceNotFound: string;
    errorServerError: string;
    errorServerUnavailable: string;
    errorModsNotDownloaded: string;
    finishingDownload: string;
    finishingLoad: string;
    instanceReadyToPlay: string;
    startingMinecraft: string;
    launchingMinecraft: string;
    minecraftStartedSuccessfully: string;
    errorLaunchingMinecraft: string;
    createdBy: string;
    whitelist: string;
    public: string;
    playing: string;
    modLoader: string;
    visibilityLabel: string;
    publicLabel: string;
    whitelistLabel: string;
    fabricLabel: string;
    imageUrlLabel: string;
    imageUrlSupport: string;
    currentUrl: string;
    refreshImage: string;
    editFabricLoader: string;
    currentLoader: string;
    syncMods: string;
    cleaningConfigAndDownloadingMods: string;
    noLoaderDetected: string;
    loadingLoaders: string;
    noLoadersAvailable: string;
    selectFabricLoader: string;
    updateLoader: string;
    updatingLoader: string;
    addModsToEncrypted: string;
    viewHiddenMods: string;
    instanceLabel: string;
    versionLabel: string;
    stableLabel: string;
    pleaseDragOnlyJarFiles: string;
    pleaseDragOnlyZipMcpackFiles: string;
    resourcePacksUploadedSuccessfully: string;
    errorUploadingResourcePacks: string;
    resourcePacksUpdated: string;
    usersCount: string;
    noUsersAdded: string;
    manage: string;
    allInstances: string;
    whitelistedOnly: string;
    notWhitelisted: string;
  };

  // Instance View
  instanceView: {
    modLoader: string;
    visibility: string;
    public: string;
    whitelist: string;
    createdBy: string;
  };

  instancePage: {
    back: string;
    play: string;
    console: string;
    mods: string;
    packs: string;
    screenshots: string;
    info: string;
    actions: string;
    loadingLogs: string;
    noLogsAvailable: string;
    errorLoadingLogs: string;
    addModFiles: string;
    image: string;
    modName: string;
    modVersion: string;
    modSource: string;
    modAuthor: string;
    discoverMods: string;
    packName: string;
    packVersion: string;
    packSource: string;
    lastUpdated: string;
    loadingMods: string;
    noModsInInstance: string;
    loadingResourcePacks: string;
    noResourcePacksInInstance: string;
    resourcePacks: string;
    resourcePacksComingSoon: string;
    screenshotsGallery: string;
    screenshotsComingSoon: string;
    noScreenshots: string;
    viewFolder: string;
    select: string;
    deselectAll: string;
    sortAndRename: string;
    delete: string;
    cancel: string;
    confirmDelete: string;
    confirmDeleteMessage: string;
    screenshotsDeleted: string;
    errorDeleting: string;
    errorRenaming: string;
    errorOpeningFolder: string;
    sortByName: string;
    sortByDate: string;
    ascending: string;
    descending: string;
    rename: string;
    newName: string;
    save: string;
    screenshotRenamed: string;
    saveToFolder: string;
    selectDestinationFolder: string;
    screenshotsSaved: string;
    errorSavingScreenshots: string;
    copyScreenshot: string;
    screenshotCopied: string;
    errorCopyingScreenshot: string;
    saveScreenshot: string;
    errorSavingScreenshot: string;
    minecraft: string;
    version: string;
    intermediaryMappings: string;
    lwjgl3: string;
    modLoader: string;
    loader: string;
    loaderVersion: string;
    loading: string;
    java: string;
    installationDirectory: string;
    javaPath: string;
    javaSourceSettings: string;
    javaSourceAuto: string;
    javaSourceInternal: string;
    javaPendingInstall: string;
    javaSettingsIgnored: string;
    javaSettingsUnusable: string;
    memoryAllocations: string;
    memory: string;
    mb: string;
    errorSavingMemory: string;
    memorySaved: string;
    memorySavedLocal: string;
    singleplayer: string;
    instanceControls: string;
    instanceControlsSaved: string;
    instanceControlsSaveError: string;
    captureMetadataEnabled: string;
    captureMetadataEnabledDesc: string;
    blockSingleplayer: string;
    blockSingleplayerDesc: string;
    disableModsSingleplayer: string;
    disableModsSingleplayerDesc: string;
    singleplayerSaved: string;
    singleplayerSaveError: string;
    singleplayerUnsupported: string;
    errorUpdatingLoader: string;
    errorLoadingLoaders: string;
    loaderUpdated: string;
    modpack: string;
    vanilla: string;
    unknown: string;
    local: string;
    nA: string;
    uploadModFiles: string;
    dragDropJarFiles: string;
    clickToSelectFiles: string;
    filesSelectedCount: string;
    uploading: string;
    uploadMods: string;
    uploadResourcePacks: string;
    dragDropZipMcpackFiles: string;
    uploadResourcePacksButton: string;
    filesSelected: string;
    modDeleted: string;
    modsDeletedSuccessfully: string;
    deleteSelected: string;
    downloadSelected: string;
    selectDownloadFolder: string;
    modSelected: string;
    modsSelected: string;
    errorDeletingMod: string;
    errorDeletingSomeMods: string;
    modsDownloadedSuccessfully: string;
    errorDownloadingSomeMods: string;
    removeMod: string;
    enabled: string;
    preparingDownload: string;
    modDownloaded: string;
  }

  // Mod Search
  modSearch: {
    title: string;
    searchPlaceholder: string;
    searching: string;
    noResults: string;
    addMod: string;
    downloading: string;
  };

  // Mod Management
  modManagement: {
    title: string;
    currentMods: string;
    noMods: string;
    removeMod: string;
    uploadMods: string;
    searchModrinth: string;
  };

  // Download Modal
  downloadModal: {
    downloading: string;
    completed: string;
    error: string;
    close: string;
    forceTerminate: string;
    back: string;
    expand: string;
    cancel: string;
    cancelling: string;
  };

  // Instance Creator
  instanceCreator: {
    title: string;
    name: string;
    namePlaceholder: string;
    version: string;
    selectVersion: string;
    fabric: string;
    imageUrl: string;
    imageUrlPlaceholder: string;
    visibility: string;
    visibilityPublic: string;
    visibilityWhitelist: string;
    pleaseCompleteFields: string;
    creatingInstance: string;
    errorCreatingInstance: string;
    configuringFabric: string;
    basicInstanceCreated: string;
    loadingVersions: string;
    searchingMods: string;
    searchMods: string;
    searchModsPlaceholder: string;
    searchResults: string;
    selectedMods: string;
    modFiles: string;
    configFiles: string;
    assetFiles: string;
    filesSelected: string;
    finalizeInstance: string;
    createWithFiles: string;
    instanceCreated: string;
    editConfiguration: string;
    instanceId: string;
    instanceIdPlaceholder: string;
    instanceIdDescription: string;
    minecraftVersion: string;
    publicDescription: string;
    whitelistDescription: string;
    editInstance: string;
    saveInstance: string;
    uploadingImage: string;
    clickToUpload: string;
    latestLabel: string;
    fabricLoader: string;
    loadingLoaders: string;
    unauthorizedAccess: string;
    imageUploadError: string;
    step1Title: string;
    step2Title: string;
    step3Title: string;
    authorizedUsers: string;
    authorizedUsersPlaceholder: string;
    createInstance: string;
    useFabric: string;
    noCategory: string;
    manageWhitelist: string;
    usersCount: string;
    userAlreadyExists: string;
    addUsernamePlaceholder: string;
    searchUsersPlaceholder: string;
    registeredUsers: string;
    noRegisteredUsers: string;
    add: string;
    noUsersFound: string;
    noUsersAdded: string;
    manage: string;
    accessManagement: string;
    instanceSecurity: string;
    emptyList: string;
    removeUser: string;
    whitelistByRole: string;
    whitelistRoleBetatesterLabel: string;
    whitelistRoleBetatesterHint: string;
    compressingImage: string;
    imageTooLarge: string;
    compressionError: string;
    savingChanges: string;
    dataTooLarge: string;
    saveError: string;
    saveSuccess: string;
    createSuccess: string;
    uploadingImageStatus: string;
    localImageWarning: string;
    readError: string;
    uploadError: string;
    finalizingInstance: string;
    finalizeSuccess: string;
    finalizeError: string;
    creatingAndUploading: string;
    createAndUploadSuccess: string;
    error: string;
    player: string;
  };

  // Settings
  settings: {
    title: string;
    subtitle: string;
    general: string;
    language_title: string;
    appearance_title: string;
    themeGlass: string;
    themeGlass_desc: string;
    themeSolid: string;
    themeSolid_desc: string;
    halloween_badge: string;
    halloween_click_treat: string;
    selectLanguage: string;
    java: string;
    javaConfig: string;
    autoDetect: string;
    javaPath: string;
    selectJava: string;
    detectedInstallations: string;
    noJavaDetected: string;
    memory: string;
    minMemory: string;
    maxMemory: string;
    save: string;
    cancel: string;
    saving: string;
    saved: string;
    configSavedSuccessfully: string;
    errorSaving: string;
    loadingConfig: string;
    errorLoadingConfig: string;
    autoCalculate: string;
    calculateOptimal: string;
    advancedConfig: string;
    customJavaArgs: string;
    customGameArgs: string;
    jvmArgs: string;
    jvmArgsPlaceholder: string;
    gameArgs: string;
    gameArgsPlaceholder: string;
    availableRAM: string;
    assignedMemory: string;
    memoryConfig: string;
    minimum: string;
    maximum: string;
    recommendations: string;
    recommendation1: string;
    recommendation2: string;
    recommendation3: string;
    recommendation4: string;
    recommendedConfig: string;
    backgroundAnimation: string;
    backgroundAnimationTitle: string;
    backgroundAnimationDescription: string;
    animatedBackground: string;
    customization: string;
    selectTheme: string;
    themeGray: string;
    themeMint: string;
    themePink: string;
    themePurple: string;
    themeOrange: string;
    themeCyan: string;
    themeOled: string;
    closeLauncherOnLaunch: string;
    closeLauncherOnLaunchDescription: string;
    captureMetadata: string;
    captureMetadataDescription: string;
    captureMetadataScope: string;
    captureDirectories: string;
    captureVideoReady: string;
    captureVideoMissing: string;
    captureChecking: string;
    captureDetectedDirectories: string;
    enableDevTools: string;
    enableDevToolsDescription: string;
    logout: string;
    general_desc: string;
    javaConfig_desc: string;
    javaRecommended: string;
    changesDiscarded: string;
    memoryAllocation: string;
    autoCalculate_desc: string;
    totalRamDetected: string;
    memory_desc: string;
  };

  // User Management
  userManagement: {
    title: string;
    managementSubtitle: string;
    users: string;
    role: string;
    admin: string;
    staff: string;
    user: string;
    permissions: string;
    canCreateInstances: string;
    canManageUsers: string;
    update: string;
    updating: string;
    updated: string;
    error: string;
    allRoles: string;
    usersLabel: string;
    staffLabel: string;
    administratorsLabel: string;
    betatesterLabel: string;
    bannedLabel: string;
    all: string;
    searchHint: string;
    reloadBtn: string;
    btnOpenLauncher: string;
    btnCloseLauncher: string;
    tipOpenLauncher: string;
    tipCloseLauncher: string;
    tipAlreadyOpen: string;
    tipAlreadyClosed: string;
    history: string;
    temporal: string;
    security: string;
    registeredMember: string;
    activityStatus: string;
    noActivity: string;
    userProfile: string;
    globalStatus: string;
    activeIdentity: string;
    inactiveIdentity: string;
    restricted: string;
    cleanAccount: string;
    whitelists: string;
    instances: string;
    noAdditionalAccess: string;
    controlPanel: string;
    adminHierarchy: string;
    manageRole: string;
    unban: string;
    sanction: string;
    suspend: string;
    reactivate: string;
    unknown: string;
    roleUser: string;
    roleStaff: string;
    roleAdmin: string;
    roleBetatester: string;
    lastAccess: string;
    noUsersFound: string;
    adjustFilters: string;
    noUsersRegistered: string;
    btnEditRole: string;
    btnDeactivateUser: string;
    btnActivateUser: string;
    btnUnbanUser: string;
    btnBanUser: string;
    changeAccessRole: string;
    btnSave: string;
    btnCancel: string;
    btnConfirm: string;
    banUserTitle: string;
    confirmBanUser: string;
    banReasonLabel: string;
    banReasonPlaceholder: string;
    defaultBanReason: string;
    openLauncherTitle: string;
    openLauncherSubtitle: string;
    openLauncherConfirm: string;
    btnOpenForAll: string;
    shutDownLauncher: string;
    securityMeasure: string;
    lockAccessWarning: string;
    statusUpdatedTitle: string;
    userStatusSuccess: string;
    userBannedTitle: string;
    userBannedSuccess: string;
    userUnbannedTitle: string;
    userUnbannedSuccess: string;
    actionCompletedTitle: string;
    usersCountActionSuccess: string;
    errorTitle: string;
    errorActionFailed: string;
    timeAgoYears: string;
    timeAgoMonths: string;
    timeAgoDays: string;
    timeAgoHours: string;
    timeAgoMinutes: string;
    timeAgoSeconds: string;
    errorLoadingUsers: string;
    errorUpdatingRole: string;
    errorChangingStatus: string;
    status: string;
  };

  // Language Selector
  languageSelector: {
    title: string;
    subtitle: string;
    selectLanguage: string;
    english: string;
    spanish: string;
    continue: string;
    rememberChoice: string;
  };

  // Skins
  skins: {
    title: string;
    dragToRotate: string;
    applySkin: string;
    changeCape: string;
    savedSkins: string;
    addSkin: string;
    dropSkinHere: string;
    edit: string;
    editSkin: string;
    deleteSkin: string;
    deleteSkinConfirm: string;
    name: string;
    skinName: string;
    skinNamePlaceholder: string;
    armStyle: string;
    wide: string;
    slim: string;
    cape: string;
    noCape: string;
    cancel: string;
    save: string;
    skinAppliedSuccessfully: string;
    skinAppliedDescription: string;
    capeAppliedSuccessfully: string;
    capeDeactivated: string;
    waitAMoment: string;
    cooldownActive: string;
    permissionError: string;
    permissionErrorDescription: string;
    errorApplyingSkin: string;
    errorApplyingCape: string;
    invalidFile: string;
    invalidFileDescription: string;
    errorProcessingFile: string;
    errorReadingFile: string;
    duplicateSkin: string;
    duplicateSkinDescription: string;
    changeCapeTitle: string;
    selectCape: string;
    applyCape: string;
    deactivateCape: string;
    yourCapes: string;
    currentSkin: string;
    mySkins: string;
    uploadSkin: string;
    pngUpTo64: string;
    active: string;
    select: string;
    ethernalCapes: string;
    noCapesYet: string;
    redeemAt: string;
  };

  // Updater
  updater: {
    title: string;
    subtitle: string;
    checking: string;
    updateAvailable: string;
    downloading: string;
    installing: string;
    completed: string;
    skip: string;
    update: string;
    download: string;
    currentVersion: string;
    newVersion: string;
    size: string;
    releaseNotes: string;
    progress: string;
    restarting: string;
    error: string;
    success: string;
    retry: string;
    continue: string;
  };

  // Store
  store: {
    title: string;
    subtitle: string;
    featured: string;
    categories: {
      all: string;
      optimization: string;
      utility: string;
      content: string;
      visual: string;
    };
    items: {
      buy: string;
      price: string;
      owned: string;
      viewDetails: string;
    };
    cart: {
      title: string;
      empty: string;
      checkout: string;
      total: string;
    };
  };

  // Banned Page
  banned: {
    title: string;
    rulesTitle: string;
    rulesIntro: string;
    respectTitle: string;
    respectPoint1: string;
    respectPoint2: string;
    respectPoint3: string;
    fairPlayTitle: string;
    fairPlayPoint1: string;
    fairPlayPoint2: string;
    fairPlayPoint3: string;
    eventsTitle: string;
    eventsPoint1: string;
    eventsPoint2: string;
    eventsPoint3: string;
    forbiddenTitle: string;
    forbiddenIntro: string;
    forbiddenPoint1: string;
    forbiddenPoint2: string;
    forbiddenPoint3: string;
    forbiddenPoint4: string;
    forbiddenPoint5: string;
    forbiddenPoint6: string;
    securityTitle: string;
    securityPoint1: string;
    securityPoint2: string;
    securityPoint3: string;
    reportTitle: string;
    reportIntro: string;
    reportPoint1: string;
    reportPoint2: string;
    reportPoint3: string;
    reportPoint4: string;
    communityTitle: string;
    communityText: string;
    communityClosing: string;
    consequencesTitle: string;
    consequencesText: string;
    footer: string;
    reasonDefault: string;
    accountSuspendedDescription: string;
    reasonLabel: string;
    iUnderstand: string;
    continue: string;
    viewTerms: string;
    terms: {
      title: string;
      lastUpdated: string;
      intro: string;
      close: string;
      sections: { title: string; body: string; bullets?: string[] }[];
    };
    deactivated: {
      title: string;
      description: string;
      nextEventsTitle: string;
      nextEventsText: string;
      closeButton: string;
      serviceStatus: string;
    };
    accessDenied: string;
    securityStatus: string;
  };
}

export const translations: Record<Language, Translations> = {
  en: {
    app: {
      title: 'Ethernal Client',
      subtitle: 'Minecraft Client',
      loading: 'Loading...',
      initializing: 'Initializing Ethernal Client...',
      checkingUpdates: 'Checking for updates...',
      error: 'Error',
      success: 'Success',
      cancel: 'Cancel',
      save: 'Save',
      delete: 'Delete',
      edit: 'Edit',
      create: 'Create',
      refresh: 'Refresh',
      search: 'Search',
      back: 'Back',
      close: 'Close',
      autoUnbanTitle: 'Auto-Unban',
      roleUpdatedTitle: 'Role updated',
      roleUpdatedText: 'Your role is now {role}',
      autoUnbanSuccess: 'You have been unbanned successfully.',
      processing: 'Processing...',
    },
    nav: {
      home: 'Home',
      instances: 'Instances',
      skins: 'Skins',
      settings: 'Settings',
      userManagement: 'User Management',
      backToInstances: 'Back to Instances',
      store: 'Store',
      users: 'Users',
    },
    auth: {
      login: 'Login',
      logout: 'Logout',
      loginWithMicrosoft: 'Login with Microsoft',
      opening: 'Opening...',
      code: 'Code',
      url: 'URL',
      ready: 'Ready',
      please: 'PLEASE',
      logIn: 'LOG-IN',
      withYourAccount: 'WITH YOUR ACCOUNT',
      slideshow_tagline: 'PREMIUM EXPERIENCE',
      slideshow_title: 'Get ready to enter<br />Ethernal Client!',
      slideshow_description: 'Jump into our epic Minecraft events! Tailored mods, custom software, and unforgettable adventures await you.',
      welcomeBack: 'Welcome back',
      continueWithMicrosoftAccount: 'Continue with your Microsoft account to launch and manage your instances.',
      needHelpSigningIn: 'Need help signing in?',
      enterYourCode: 'Enter your code',
      openLinkToComplete: 'Open the link below in your browser and enter the code to complete sign-in.',
      clickToCopy: 'Click to copy',
      iveEnteredTheCode: "I've entered the code",
      waitingForSignIn: 'Waiting for sign-in...',
      back: 'Back',
    },
    instances: {
      title: 'Instances',
      subtitle: 'Manage your Minecraft installations and modpacks.',
      createInstance: 'Add Instance',
      searchingInstances: 'Searching instances...',
      loadingInstances: 'Loading instances...',
      noInstances: 'No instances found',
      noInstancesDescription: 'Create your first instance to get started',
      searchPlaceholder: 'Search instances...',
      refreshInstances: 'Refresh',
      all: 'All',
      whitelistedOnly: 'Whitelisted Only',
      notWhitelisted: 'Not Whitelisted',
    },
    instanceList: {
      downloading: 'Downloading',
      loading: 'Loading',
      play: 'Play',
      viewFolder: 'View Folder',
      manageMods: 'Manage Mods',
      updateConfig: 'Update Config',
      edit: 'Edit',
      delete: 'Delete',
      noInstancesFound: 'No instances found',
      noInstancesFoundDescription: 'No instances found for "{searchQuery}"',
      useSearchBar: 'Use the search bar to find instances',
      editInstance: 'Edit Instance',
      instanceName: 'Instance Name',
      instanceNamePlaceholder: 'Enter instance name...',
      minecraftVersion: 'Minecraft Version',
      minecraftVersionPlaceholder: 'Select version...',
      useFabric: 'Use Fabric',
      imageUrl: 'Image URL',
      imageUrlPlaceholder: 'Enter image URL...',
      visibility: 'Visibility',
      publicOption: 'Public',
      whitelistOption: 'Whitelist',
      whitelistUsernames: 'Whitelist Usernames',
      whitelistUsernamesPlaceholder: 'Enter usernames separated by commas...',
      cancel: 'Cancel',
      save: 'Save',
      addMods: 'Add Mods',
      searchModsPlaceholder: 'Search for mods...',
      searching: 'Searching...',
      search: 'Search',
      downloads: 'downloads',
      followers: 'followers',
      gameVersions: 'Game Versions',
      add: 'Add',
      noModsFound: 'No mods found for "{query}"',
      noModsFoundDescription: 'Try a different search term',
      searchModrinthMods: 'Search Modrinth Mods',
      searchModrinthDescription: 'Search and add mods from Modrinth',
      manageModsTitle: 'Manage Mods',
      currentMods: 'Current Mods',
      jar: 'JAR',
      path: 'Path',
      size: 'Size',
      modified: 'Modified',
      remove: 'Remove',
      more: 'more',
      otherMods: 'other',
      noModsInInstance: 'No mods in this instance',
      noModsInInstanceDescription: 'Add mods to get started',
      addModsTitle: 'Add Mods',
      uploadJarFiles: 'Upload JAR Files',
      filesSelected: 'files selected',
      uploadMods: 'Upload Mods',
      searchModrinth: 'Search Modrinth',
      searchModrinthDescription2: 'Search and add mods from Modrinth',
      searchModsButton: 'Search Mods',
      information: 'Information',
      modsAutoInstall: 'Mods will be automatically installed',
      onlyJarFiles: 'Only JAR files are supported',
      modrinthCompatible: 'Modrinth compatible mods only',
      minecraftVersionInfo: 'Minecraft Version',
      fabricLoader: 'Fabric Loader',
      updateConfigTitle: 'Update Configuration',
      selectedInstance: 'Selected Instance',
      name: 'Name',
      id: 'ID',
      version: 'Version',
      loader: 'Loader',
      importantWarning: 'Important Warning',
      warningDescription: 'This will replace all configuration files in the instance',
      warningPoint1: 'Backup your current configuration before proceeding',
      warningPoint2: 'This action cannot be undone',
      warningPoint3: 'Make sure the ZIP file contains the correct structure',
      selectZipFile: 'Select ZIP File',
      fileSelected: 'File Selected',
      zipFormat: 'ZIP Format',
      zipFormatDescription: 'The ZIP file should contain:',
      zipFormatPoint1: 'config/ folder with configuration files',
      zipFormatPoint2: 'mods/ folder with mod files',
      zipFormatPoint3: 'Any other necessary files',
      updating: 'Updating...',
      updateConfigButton: 'Update Configuration',
      pleaseSelectValidZip: 'Please select a valid ZIP file',
      configUpdatedSuccessfully: 'Configuration updated successfully: {count} files',
      errorUpdatingConfig: 'Error updating configuration',
      errorUnknown: 'Unknown error',
      deleteModConfirm: 'Are you sure you want to delete "{name}"?',
      modDeletedSuccessfully: 'Mod "{name}" deleted successfully',
      errorDeletingMod: 'Error deleting mod',
      modsUploadedSuccessfully: 'Mods uploaded successfully: {count} files',
      errorUploadingMods: 'Error uploading mods',
      pleaseDragOnlyJarFiles: 'Please drag only .jar files',
      pleaseDragOnlyZipMcpackFiles: 'Please drag only .zip or .mcpack files',
      resourcePacksUploadedSuccessfully: 'Resource packs uploaded successfully: {count} files',
      errorUploadingResourcePacks: 'Error uploading resource packs',
      resourcePacksUpdated: 'Resource packs updated',
      usersCount: 'Authorized Users',
      noUsersAdded: 'No authorized users added',
      manage: 'Manage',
      modDownloadedSuccessfully: 'Mod "{title}" downloaded successfully to "{name}"',
      errorDownloadingMod: 'Error downloading mod',
      deleteInstanceConfirm: 'Are you sure you want to delete instance "{id}"?',
      deleteInstanceTitle: 'Delete instance',
      deleteInstanceWarning: 'This will permanently delete the instance and all its files. This action cannot be undone.',
      startingDownload: 'Starting download...',
      downloadingAssetsFirstTime: 'Downloading assets for first time...',
      loadingInstance: 'Loading instance...',
      verifyingInstance: 'Verifying instance...',
      loadingConfiguration: 'Loading configuration...',
      preparingFiles: 'Preparing files...',
      verifyingAssets: 'Verifying assets...',
      checkingAvailableMods: 'Checking available mods...',
      preparingMods: 'Preparing mods...',
      verifyingServer: 'Verifying server...',
      serverAvailable: 'Server available',
      serverProblems: 'Server problems detected',
      serverUnavailable: 'Server unavailable',
      startingModDownload: 'Starting mod download...',
      loadingMods: 'Loading mods...',
      modsDownloadedCorrectly: 'Mods downloaded correctly',
      tryingAlternativeMethod: 'Trying alternative method...',
      modsDownloadedAlternative: 'Mods downloaded using alternative method',
      errorInvalidParams: 'Invalid parameters',
      errorInstanceNotFound: 'Instance not found',
      errorServerError: 'Server error',
      errorServerUnavailable: 'Server unavailable',
      errorModsNotDownloaded: 'Mods not downloaded',
      finishingDownload: 'Finishing download...',
      finishingLoad: 'Finishing load...',
      instanceReadyToPlay: 'Instance ready to play',
      startingMinecraft: 'Starting Minecraft...',
      launchingMinecraft: 'Launching Minecraft...',
      minecraftStartedSuccessfully: 'Minecraft started successfully',
      errorLaunchingMinecraft: 'Error launching Minecraft',
      createdBy: 'Created by',
      whitelist: 'Whitelist',
      public: 'Public',
      playing: 'Playing',
      modLoader: 'Mod Loader',
      visibilityLabel: 'Visibility',
      publicLabel: 'Public',
      whitelistLabel: 'Whitelist',
      fabricLabel: 'Fabric',
      imageUrlLabel: 'Image URL (optional)',
      imageUrlSupport: 'Supports PNG, JPG, GIF and Giphy URLs',
      currentUrl: 'Current URL',
      refreshImage: 'Refresh',
      editFabricLoader: 'Edit Fabric Loader',
      currentLoader: 'Current Loader',
      syncMods: 'Sync',
      cleaningConfigAndDownloadingMods: 'Cleaning configuration and downloading updated mods...',
      noLoaderDetected: 'No current loader detected',
      loadingLoaders: 'Loading loaders...',
      noLoadersAvailable: 'No loaders available for this version',
      selectFabricLoader: 'Select Fabric Loader',
      updateLoader: 'Update Loader',
      updatingLoader: 'Updating...',
      addModsToEncrypted: 'Add Mods',
      viewHiddenMods: 'View Hidden Mods',
      instanceLabel: 'Instance',
      versionLabel: 'Version',
      stableLabel: 'Stable',
      allInstances: 'All Instances',
      whitelistedOnly: 'Whitelisted Only',
      notWhitelisted: 'Not Whitelisted',
    },
    instanceView: {
      modLoader: 'Mod Loader',
      visibility: 'Visibility',
      public: 'Public',
      whitelist: 'Whitelist',
      createdBy: 'Created by',
    },
    instancePage: {
      back: 'Back',
      play: 'Play',
      console: 'Console',
      mods: 'Mods',
      packs: 'Packs',
      screenshots: 'Screenshots',
      info: 'Info',
      actions: 'Actions',
      loadingLogs: 'Loading logs...',
      noLogsAvailable: 'No logs available yet. Logs will appear when the instance runs.',
      errorLoadingLogs: 'Error loading logs:',
      addModFiles: 'Add Mod Files',
      image: 'Image',
      modName: 'Mod Name',
      modVersion: 'Mod version',
      modSource: 'Mod source',
      modAuthor: 'Author',
      discoverMods: 'Discover Mods',
      packName: 'Pack Name',
      packVersion: 'Pack version',
      packSource: 'Pack source',
      lastUpdated: 'Last updated',
      loadingMods: 'Loading mods...',
      noModsInInstance: 'No mods in this instance',
      loadingResourcePacks: 'Loading resource packs...',
      noResourcePacksInInstance: 'No resource packs in this instance',
      resourcePacks: 'Resource Packs',
      resourcePacksComingSoon: 'Resource packs management coming soon...',
      screenshotsGallery: 'Screenshots',
      screenshotsComingSoon: 'Screenshots gallery coming soon...',
      noScreenshots: 'No screenshots found',
      viewFolder: 'View Folder',
      select: 'Select All',
      deselectAll: 'Deselect All',
      sortAndRename: 'Sort & Rename',
      delete: 'Delete',
      cancel: 'Cancel',
      confirmDelete: 'Confirm Delete',
      confirmDeleteMessage: 'Are you sure you want to delete {count} screenshot(s)?',
      screenshotsDeleted: 'Screenshots deleted successfully',
      errorDeleting: 'Error deleting screenshots',
      errorRenaming: 'Error renaming',
      errorOpeningFolder: 'Error opening folder',
      sortByName: 'Sort by Name',
      sortByDate: 'Sort by Date',
      ascending: 'Ascending',
      descending: 'Descending',
      rename: 'Rename',
      newName: 'New name',
      save: 'Save',
      screenshotRenamed: 'Screenshot renamed successfully',
      saveToFolder: 'Save to Folder',
      selectDestinationFolder: 'Select Destination Folder',
      screenshotsSaved: '{count} screenshot(s) saved successfully',
      errorSavingScreenshots: 'Error saving screenshots',
      copyScreenshot: 'Copy image',
      screenshotCopied: 'Image copied to clipboard',
      errorCopyingScreenshot: 'Error copying image',
      saveScreenshot: 'Save screenshot',
      errorSavingScreenshot: 'Error saving screenshot',
      minecraft: 'Minecraft',
      version: 'Version',
      intermediaryMappings: 'Intermediary Mappings',
      lwjgl3: 'LWJGL 3',
      modLoader: 'Mod Loader',
      loader: 'Loader',
      loaderVersion: 'Loader Version',
      loading: 'Loading...',
      java: 'Java',
      installationDirectory: 'Installation Directory',
      javaPath: 'Automatic',
      javaSourceSettings: 'Chosen in Settings',
      javaSourceAuto: 'Automatic',
      javaSourceInternal: "Launcher's own Java",
      javaPendingInstall: 'Will be installed when you play',
      javaSettingsIgnored: 'Settings has Java {saved} saved, but this version needs Java {needed}. Another one is used automatically.',
      javaSettingsUnusable: 'The Java saved in Settings cannot be used (it does not exist or is not 64-bit). Another one is used automatically.',
      memoryAllocations: 'Memory Allocations',
      memory: 'Memory',
      mb: 'MB',
      errorSavingMemory: 'Error saving memory:',
      memorySaved: 'Memory configuration saved',
      memorySavedLocal: 'Memory configuration saved locally',
      singleplayer: 'Singleplayer',
      instanceControls: 'Instance controls',
      instanceControlsSaved: 'Instance controls saved',
      instanceControlsSaveError: 'Could not save the instance controls:',
      captureMetadataEnabled: 'Add metadata to external captures',
      captureMetadataEnabledDesc: 'For this instance, tag local images and videos with the active session player. Applies to all players within a few seconds, including running games. Nothing is uploaded. F2 remains controlled by Ethernal Watermark.',
      blockSingleplayer: 'Block singleplayer',
      blockSingleplayerDesc: 'Players cannot open or create local worlds in this instance.',
      disableModsSingleplayer: 'Turn off mods in singleplayer',
      disableModsSingleplayerDesc: 'In a local world the mods stop acting, except the ones the game needs (Fabric API, performance mods). Turning it on applies right away, even with the game open. If you turn it off while someone is in a world, the mods come back when they leave that world.',
      singleplayerSaved: 'Singleplayer settings saved',
      singleplayerSaveError: 'Could not save the singleplayer settings:',
      singleplayerUnsupported: 'This Minecraft version does not support the singleplayer controls yet (only 1.21.1 and 26.3).',
      errorUpdatingLoader: 'Error updating Fabric Loader:',
      errorLoadingLoaders: 'Error loading loaders:',
      loaderUpdated: 'Fabric Loader updated:',
      modpack: 'Modpack',
      vanilla: 'Vanilla',
      unknown: 'Unknown',
      local: 'Local',
      nA: 'N/A',
      uploadModFiles: 'Upload Mod Files',
      dragDropJarFiles: 'Drag and drop .jar files here',
      clickToSelectFiles: 'or click to select files',
      filesSelectedCount: 'Files selected ({count}):',
      uploading: 'Uploading...',
      uploadMods: 'Upload mods',
      uploadResourcePacks: 'Upload Resource Packs',
      dragDropZipMcpackFiles: 'Drag and drop .zip or .mcpack files here',
      uploadResourcePacksButton: 'Upload resource packs',
      filesSelected: 'Files selected ({count}):',
      modDeleted: 'Mod deleted',
      modsDeletedSuccessfully: '{count} mods deleted successfully',
      deleteSelected: 'Delete Selected',
      downloadSelected: 'Download Selected',
      selectDownloadFolder: 'Select Download Folder',
      modSelected: 'mod selected',
      modsSelected: 'mods selected',
      errorDeletingMod: 'Error deleting mod',
      errorDeletingSomeMods: 'Error deleting some mods',
      modsDownloadedSuccessfully: '{count} mods downloaded successfully',
      errorDownloadingSomeMods: 'Error downloading some mods',
      removeMod: 'Remove Mod',
      enabled: 'Enabled',
      preparingDownload: 'Preparing download...',
      modDownloaded: 'Mod downloaded successfully',
    },
    modSearch: {
      title: 'Add Mods',
      searchPlaceholder: 'Search for mods...',
      searching: 'Searching...',
      noResults: 'No mods found',
      addMod: 'Add Mod',
      downloading: 'Downloading...',
    },
    modManagement: {
      title: 'Manage Mods',
      currentMods: 'Current Mods',
      noMods: 'No mods in this instance',
      removeMod: 'Remove Mod',
      uploadMods: 'Upload Mods',
      searchModrinth: 'Search Modrinth',
    },
    downloadModal: {
      downloading: 'Downloading content...',
      completed: 'Download completed',
      error: 'Error',
      close: 'Close',
      forceTerminate: 'FORCE TERMINATE',
      back: 'Back',
      expand: 'Expand',
      cancel: 'Cancel',
      cancelling: 'Cancelling...',
    },
    instanceCreator: {
      title: 'Instance Creator',
      name: 'Name',
      namePlaceholder: 'Instance name',
      version: 'Version',
      selectVersion: 'Select Version',
      fabric: 'Fabric',
      imageUrl: 'Image URL',
      imageUrlPlaceholder: 'Enter image URL...',
      visibility: 'Visibility',
      visibilityPublic: 'Public',
      visibilityWhitelist: 'Whitelist',
      pleaseCompleteFields: 'Please complete all required fields',
      creatingInstance: 'Creating instance...',
      errorCreatingInstance: 'Error creating instance',
      configuringFabric: 'Configuring Fabric...',
      basicInstanceCreated: 'Basic instance created',
      loadingVersions: 'Loading versions...',
      searchingMods: 'Searching on Modrinth...',
      searchMods: 'Search',
      searchModsPlaceholder: 'Search for mods...',
      searchResults: 'Search Results',
      selectedMods: 'Selected Mods',
      modFiles: 'Mod Files (.jar)',
      configFiles: 'Config Files',
      assetFiles: 'Asset/Extra Files',
      filesSelected: 'files selected',
      finalizeInstance: 'Finalize Instance',
      createWithFiles: 'Create with Files',
      instanceCreated: 'Instance Created',
      editConfiguration: 'Back to Basic Edit',
      instanceId: 'Instance ID',
      instanceIdPlaceholder: 'Enter unique instance ID...',
      instanceIdDescription: 'Unique identifier for this instance (letters, numbers, hyphens only)',
      minecraftVersion: 'Minecraft Version',
      publicDescription: 'Available for everyone',
      whitelistDescription: 'Only for authorized users',
      editInstance: 'Edit Instance',
      saveInstance: 'Save Instance',
      uploadingImage: 'Uploading image...',
      clickToUpload: 'Click to upload image',
      latestLabel: 'Latest',
      fabricLoader: 'Fabric Loader',
      loadingLoaders: 'Loading loaders...',
      unauthorizedAccess: 'You do not have permission to edit this instance.',
      imageUploadError: 'Error uploading image',
      step1Title: 'Instance Configuration',
      step2Title: 'Add Mods from Modrinth',
      step3Title: 'Upload Local Files (Advanced)',
      authorizedUsers: 'Authorized Users',
      authorizedUsersPlaceholder: 'username1, username2, ...',
      createInstance: 'Create Instance',
      useFabric: 'Use Fabric Loader (Recommended)',
      noCategory: 'No Category',
      manageWhitelist: 'Manage Whitelist',
      usersCount: 'Authorized Users',
      userAlreadyExists: 'User is already in the list',
      addUsernamePlaceholder: 'Add username...',
      searchUsersPlaceholder: 'Search registered users...',
      registeredUsers: 'Registered users',
      noRegisteredUsers: 'No registered users available',
      add: 'Add',
      noUsersFound: 'No users found in the list',
      noUsersAdded: 'No authorized users added',
      manage: 'Manage',
      accessManagement: 'Access Management',
      instanceSecurity: 'Instance Security',
      emptyList: 'Empty List',
      removeUser: 'Remove User',
      whitelistByRole: 'By role',
      whitelistRoleBetatesterLabel: 'Betatester',
      whitelistRoleBetatesterHint: 'Grants access to everyone with the Betatester role, automatically.',
      compressingImage: 'Compressing image...',
      imageTooLarge: 'The image is too large. Please use an external URL or a smaller image.',
      compressionError: 'Error compressing image: {error}',
      savingChanges: 'Saving changes...',
      dataTooLarge: 'The data is too large to send.',
      saveError: 'Error saving changes',
      saveSuccess: 'Changes saved successfully',
      createSuccess: 'Instance created successfully',
      uploadingImageStatus: 'Uploading image...',
      localImageWarning: 'Using local image (data URL). Server upload unavailable.',
      readError: 'Error reading file',
      uploadError: 'Error uploading image',
      finalizingInstance: 'Finalizing instance...',
      finalizeSuccess: 'Instance finalized successfully',
      finalizeError: 'Error finalizing instance: {error}',
      creatingAndUploading: 'Creating instance and uploading files...',
      createAndUploadSuccess: 'Instance created and files uploaded successfully',
      error: 'Error',
      player: 'Player',
    },
    settings: {
      title: 'Settings',
      subtitle: 'Configure your launcher',
      general: 'General',
      language_title: 'Language',
      appearance_title: 'Appearance',
      themeGlass: 'Glass',
      themeGlass_desc: 'Translucent surfaces over a lit background.',
      themeSolid: 'Classic',
      themeSolid_desc: 'Flat black, no transparency or blur.',
      halloween_badge: 'Spooky Season',
      halloween_click_treat: 'Happy Halloween! Click for trick-or-treat',
      selectLanguage: 'Select Language',
      java: 'Java',
      javaConfig: 'Java Configuration',
      autoDetect: 'Auto Detect',
      javaPath: 'Java Path',
      selectJava: 'Select Java...',
      detectedInstallations: 'Detected Java installations',
      noJavaDetected: 'No Java installations detected',
      memory: 'Memory',
      minMemory: 'Min Memory',
      maxMemory: 'Max Memory',
      save: 'Save',
      cancel: 'Cancel',
      saving: 'Saving...',
      saved: 'Saved',
      configSavedSuccessfully: 'Configuration saved successfully',
      errorSaving: 'Error saving settings',
      loadingConfig: 'Loading configuration...',
      errorLoadingConfig: 'Error loading configuration',
      autoCalculate: 'Auto Calculate',
      calculateOptimal: 'Calculate Optimal',
      advancedConfig: 'Advanced Options',
      customJavaArgs: 'Custom Java Args',
      customGameArgs: 'Custom Game Args',
      jvmArgs: 'JVM Args',
      jvmArgsPlaceholder: 'Enter JVM arguments...',
      gameArgs: 'Game Args',
      gameArgsPlaceholder: 'Enter Game arguments...',
      availableRAM: 'Available RAM',
      backgroundAnimation: 'Background Animation',
      backgroundAnimationTitle: 'Background Animations',
      backgroundAnimationDescription: 'Enable or disable background animation to improve performance',
      animatedBackground: 'Animated Background',
      customization: 'Customization',
      selectTheme: 'Select Theme',
      themeGray: 'Black',
      themeMint: 'Mint',
      themePink: 'Pink',
      themePurple: 'Purple',
      themeOrange: 'Orange',
      themeCyan: 'Cyan',
      themeOled: 'OLED',
      closeLauncherOnLaunch: 'Close Launcher on Launch',
      closeLauncherOnLaunchDescription: 'Automatically close the launcher when Minecraft starts',
      captureMetadata: 'External capture metadata',
      captureMetadataDescription: 'Metadata is enabled by default. The administrator can disable it per instance, next to the singleplayer controls. These local options configure capture folders. No images or videos are uploaded or kept in a separate library.',
      captureMetadataScope: 'PNG/JPEG and finalized MP4/MOV/MKV/WebM in detected folders while Minecraft is running. Includes unrelated captures saved there; the contents are not verified. F2 is handled by Ethernal Watermark. Clipboard-only captures, direct Gyazo uploads and fragmented/live video containers are excluded. Folder changes apply on the next game launch. Disabling metadata for an instance does not remove existing tags.',
      captureDirectories: 'Additional capture folders (absolute paths, one per line; includes up to 3 subfolder levels)',
      captureVideoReady: 'The Bigotes native writer is built into the launcher. No additional downloads are required.',
      captureVideoMissing: 'This build does not include Bigotes native video metadata support. PNG/JPEG remain available.',
      captureChecking: 'Checking capture folders and native video support…',
      captureDetectedDirectories: 'Detected capture folders',
      enableDevTools: 'Enable Developer Tools',
      enableDevToolsDescription: 'Enable F12 to open developer tools (Admin only)',
      assignedMemory: 'Assigned Memory',
      memoryConfig: 'Memory Configuration',
      minimum: 'Minimum',
      maximum: 'Maximum',
      recommendations: '💡 Recommendations',
      recommendation1: 'For versions 1.17+: Minimum 3GB, Maximum 6-8GB',
      recommendation2: 'For versions 1.16-: Minimum 2GB, Maximum 4GB',
      recommendation3: 'Do not assign more than 75% of your total RAM',
      recommendation4: 'Leave at least 2GB free for the system',
      recommendedConfig: 'Recommended Config',
      logout: 'Logout',
      general_desc: 'Configure basic application preferences.',
      javaConfig_desc: 'Manage Java execution and memory settings.',
      javaRecommended: 'Java 21 is recommended for better compatibility.',
      changesDiscarded: 'Changes discarded',
      memoryAllocation: 'Memory Allocation',
      autoCalculate_desc: 'Recommended for stable performance',
      totalRamDetected: 'Total RAM detected on your PC:',
      memory_desc: 'Memory Configuration'
    },
    userManagement: {
      title: 'User Management',
      managementSubtitle: 'Manage platform users and roles',
      users: 'Users',
      role: 'Role',
      admin: 'Administrator',
      staff: 'Staff',
      user: 'User',
      permissions: 'Permissions',
      canCreateInstances: 'Can Create Instances',
      canManageUsers: 'Can Manage Users',
      update: 'Update',
      updating: 'Updating...',
      updated: 'Updated',
      error: 'Error',
      allRoles: 'All Roles',
      usersLabel: 'Users',
      staffLabel: 'Staff',
      administratorsLabel: 'Administrators',
      betatesterLabel: 'Beta Testers',
      bannedLabel: 'Banned',
      all: 'All',
      searchHint: 'Search users...',
      reloadBtn: 'Reload users',
      btnOpenLauncher: 'Open Launcher',
      btnCloseLauncher: 'Shut Down Launcher',
      tipOpenLauncher: 'Open the launcher for all users',
      tipCloseLauncher: 'Shut down the launcher for all non-admins',
      tipAlreadyOpen: 'The launcher is already open for everyone',
      tipAlreadyClosed: 'The launcher is already closed',
      history: 'History',
      temporal: 'Timeline',
      security: 'Security',
      registeredMember: 'Registered Member',
      activityStatus: 'Activity Status',
      noActivity: 'No previous activity',
      userProfile: 'User Profile',
      globalStatus: 'Global Status',
      activeIdentity: 'Active Identity',
      inactiveIdentity: 'Inactive Identity',
      restricted: 'Restricted',
      cleanAccount: 'Clean Account',
      whitelists: 'Whitelists',
      instances: 'Instances',
      noAdditionalAccess: 'No additional access recorded',
      controlPanel: 'Control Panel',
      adminHierarchy: 'Administrative Hierarchy - Level 1',
      manageRole: 'Manage Role',
      unban: 'Revoke Ban',
      sanction: 'Ban',
      suspend: 'Suspend Access',
      reactivate: 'Reactivate Account',
      unknown: 'Unknown',
      roleUser: 'User',
      roleStaff: 'Staff',
      roleAdmin: 'Admin',
      roleBetatester: 'Betatester',
      lastAccess: 'Last access',
      noUsersFound: 'No users found',
      adjustFilters: 'Try adjusting search filters or changing the role tab to see more results.',
      noUsersRegistered: 'No users registered in the system yet.',
      btnEditRole: 'Edit Role',
      btnDeactivateUser: 'Deactivate User',
      btnActivateUser: 'Activate User',
      btnUnbanUser: 'Unban User',
      btnBanUser: 'Ban User',
      changeAccessRole: 'CHANGE ACCESS ROLE',
      btnSave: 'SAVE',
      btnCancel: 'CANCEL',
      btnConfirm: 'CONFIRM',
      banUserTitle: 'Ban User',
      confirmBanUser: 'Are you sure you want to ban {gamertag}? They will lose access immediately.',
      banReasonLabel: 'Ban Reason',
      banReasonPlaceholder: 'Write the reason here...',
      defaultBanReason: 'Community guidelines violation',
      openLauncherTitle: 'Open Launcher',
      openLauncherSubtitle: 'Enable access for all users.',
      openLauncherConfirm: 'Are you sure you want to <span class="text-white font-semibold">open the launcher for everyone</span>? This will allow them to enter the launcher immediately.',
      btnOpenForAll: 'Open for All',
      shutDownLauncher: 'Shut Down Launcher',
      securityMeasure: 'Security Measure',
      lockAccessWarning: 'This will <span class="text-red-400 font-black">lock access</span> immediately for all non-admin users. Do you wish to continue?',
      statusUpdatedTitle: 'Status Updated',
      userStatusSuccess: 'User {gamertag} has been {status} successfully.',
      userBannedTitle: 'User Banned',
      userBannedSuccess: '{gamertag} has been banned successfully.',
      userUnbannedTitle: 'User Unbanned',
      userUnbannedSuccess: '{gamertag} has been unbanned successfully.',
      actionCompletedTitle: 'Action Completed',
      usersCountActionSuccess: '{count} users have been {status} successfully.',
      errorTitle: 'Error',
      errorActionFailed: 'Could not {action} users.',
      timeAgoYears: '{n} years ago',
      timeAgoMonths: '{n} months ago',
      timeAgoDays: '{n} days ago',
      timeAgoHours: '{n} hours ago',
      timeAgoMinutes: '{n} minutes ago',
      timeAgoSeconds: 'seconds ago',
      errorLoadingUsers: 'Error loading users from server.',
      errorUpdatingRole: 'Error updating user role.',
      errorChangingStatus: 'Error changing user access status.',
      status: 'Status',
    },
    languageSelector: {
      title: 'Welcome to Ethernal Client',
      subtitle: 'Select your preferred language',
      selectLanguage: 'Select Language',
      english: 'English',
      spanish: 'Spanish',
      continue: 'Continue',
      rememberChoice: 'Remember my choice',
    },
    skins: {
      title: 'Skins',
      dragToRotate: 'Drag to rotate',
      applySkin: 'Apply skin',
      changeCape: 'Change cape',
      savedSkins: 'Saved skins',
      addSkin: 'Add skin',
      dropSkinHere: 'Drop skin here',
      edit: 'Edit',
      editSkin: 'Edit skin',
      deleteSkin: 'Delete',
      deleteSkinConfirm: 'Are you sure you want to delete this skin?',
      name: 'Name',
      skinName: 'Skin name',
      skinNamePlaceholder: 'Skin name',
      armStyle: 'Arm style',
      wide: 'Wide',
      slim: 'Slim',
      cape: 'Cape',
      noCape: 'No cape',
      cancel: 'Cancel',
      save: 'Save',
      skinAppliedSuccessfully: 'Skin applied successfully',
      skinAppliedDescription: 'The skin has been applied correctly to your Minecraft account',
      capeAppliedSuccessfully: 'Cape applied successfully',
      capeDeactivated: 'Cape deactivated',
      waitAMoment: 'Wait a moment',
      permissionError: 'Permission error',
      permissionErrorDescription: 'You do not have permission to change the skin. Verify that your Minecraft session is active.',
      errorApplyingSkin: 'Error applying skin',
      errorApplyingCape: 'Error applying cape',
      invalidFile: 'Invalid file',
      invalidFileDescription: 'Please drag a valid image file (PNG, JPG, etc.)',
      errorProcessingFile: 'Error processing file',
      errorReadingFile: 'Error reading file',
      duplicateSkin: 'Duplicate skin',
      duplicateSkinDescription: 'This skin is already saved',
      changeCapeTitle: 'Change cape',
      selectCape: 'Select cape',
      applyCape: 'Apply cape',
      deactivateCape: 'Deactivate cape',
      yourCapes: 'Your capes',
      cooldownActive: 'Cooldown active: {seconds} seconds remaining',
      currentSkin: 'Current Skin',
      mySkins: 'My Skins',
      uploadSkin: 'Upload Skin',
      pngUpTo64: 'PNG up to 64x64',
      active: 'Active',
      select: 'Select',
      ethernalCapes: 'Ethernal Capes',
      noCapesYet: "You don't have capes yet.",
      redeemAt: 'Redeem a code at',
    },
    updater: {
      title: 'Update Available',
      subtitle: 'A new version is available',
      checking: 'Checking for updates...',
      updateAvailable: 'Update Available',
      downloading: 'Downloading',
      installing: 'Installing update...',
      completed: 'Update completed',
      skip: 'Skip',
      update: 'Update',
      download: 'Download',
      currentVersion: 'Current Version',
      newVersion: 'New Version',
      size: 'Size',
      releaseNotes: 'Release Notes',
      progress: 'Progress',
      restarting: 'The launcher will restart automatically once the update is installed',
      error: 'Error',
      success: 'Update Successful',
      retry: 'Retry',
      continue: 'Continue',
    },
    store: {
      title: 'Ethernal Mod Store',
      subtitle: 'Exclusive mods and utilities',
      featured: 'Featured Mods',
      categories: {
        all: 'All',
        optimization: 'Optimization',
        utility: 'Utility',
        content: 'Content',
        visual: 'Visual',
      },
      items: {
        buy: 'Purchase',
        price: 'Price',
        owned: 'Owned',
        viewDetails: 'View Details',
      },
      cart: {
        title: 'Your Cart',
        empty: 'Cart is empty',
        checkout: 'Checkout',
        total: 'Total',
      },
    },
    banned: {
      title: 'You have been banned',
      rulesTitle: 'Community Rules',
      rulesIntro: 'Welcome to the Ethernal Studio community. These rules are designed to ensure everyone enjoys a positive, safe, and fun experience.',
      respectTitle: 'Respect and Coexistence',
      respectPoint1: '<strong>Treat everyone with respect.</strong> We do not tolerate harassment, discrimination, bullying, or insults of any kind. This includes offensive comments regarding race, gender, sexual orientation, religion, disability, or any personal characteristic.',
      respectPoint2: '<strong>Appropriate communication.</strong> Maintain respectful language in chat, voice, and any communication medium. Avoid spam, excessive caps, and inappropriate content.',
      respectPoint3: '<strong>Conflict resolution.</strong> If you have a problem with another player, contact a moderator instead of confronting them publicly.',
      fairPlayTitle: 'Fair Play',
      fairPlayPoint1: '<strong>No cheating.</strong> The use of hacks, unauthorized mods, bug exploits, or any unfair advantage is not permitted. Fair play is fundamental for everyone.',
      fairPlayPoint2: '<strong>No griefing.</strong> Destroying, stealing, or sabotaging other players\' builds and belongings without explicit permission is prohibited, except in designated PvP zones.',
      fairPlayPoint3: '<strong>Respect event rules.</strong> Each event has its own specific rules. Make sure to read and follow them carefully.',
      eventsTitle: 'Event Participation',
      eventsPoint1: '<strong>Punctuality.</strong> Try to arrive on time for events. If you know you will be late or cannot attend, notify in advance when possible.',
      eventsPoint2: '<strong>Follow staff instructions.</strong> Moderators and organizers are here to help. Respect their decisions and guidance during events.',
      eventsPoint3: '<strong>Participate in good faith.</strong> Come to have fun and contribute to a positive experience for everyone. Do not try to ruin the experience for other participants.',
      forbiddenTitle: 'Forbidden Content',
      forbiddenIntro: 'Strictly prohibited:',
      forbiddenPoint1: 'Sexual, violent, or disturbing content',
      forbiddenPoint2: 'Apology for hate or violence',
      forbiddenPoint3: 'Promotion of illegal activities',
      forbiddenPoint4: 'Selling or trading accounts',
      forbiddenPoint5: 'Unauthorized advertising or promotion',
      forbiddenPoint6: 'Sharing false or misleading information',
      securityTitle: 'Security and Privacy',
      securityPoint1: '<strong>Protect your personal info.</strong> Do not share or request personal information like address, phone number, school, or full names.',
      securityPoint2: '<strong>Report concerning behavior.</strong> If you see something that concerns you, especially related to the safety of minors, report it immediately to staff.',
      securityPoint3: '<strong>Personal accounts.</strong> Do not share your Minecraft account with others. You are responsible for all activity on your account.',
      reportTitle: 'Reporting Issues',
      reportIntro: 'If you experience or witness a violation of these rules:',
      reportPoint1: '1. Document what happened (screenshots, time, players involved)',
      reportPoint2: '2. Contact an available moderator',
      reportPoint3: '3. Send a formal report via our ticket system',
      reportPoint4: '4. Do not take justice into your own hands',
      communityTitle: 'Let\'s Build Together',
      communityText: 'Our community is what we make of it. We appreciate your commitment to these rules and your contribution to creating a welcoming environment for all players.',
      communityClosing: 'Have fun, play fair, and be kind!',
      consequencesTitle: 'Consequences',
      consequencesText: 'Violations may result in:<ul class="list-disc list-inside mt-2 space-y-1"><li><strong>Verbal warning</strong> for minor infractions or first time</li><li><strong>Temporary kick</strong> from the server or event</li><li><strong>Temporary suspension</strong> from the community (days or weeks)</li><li><strong>Permanent ban</strong> for serious infractions or recurrence</li></ul><p class="mt-2">Staff decisions are final. You can appeal serious decisions by contacting administration through official channels.</p>',
      footer: 'Last update: January 2026. Staff reserves the right to update these rules as necessary.',
      reasonDefault: 'Community rules have been violated.',
      accountSuspendedDescription: 'Your account has been temporarily suspended for violating our community rules.',
      reasonLabel: 'REASON:',
      iUnderstand: 'I UNDERSTAND',
      continue: 'CONTINUE',
      viewTerms: 'View Terms & Conditions',
      terms: {
        title: 'Terms & Conditions',
        lastUpdated: 'Last updated: December 13, 2025',
        intro: 'Welcome to Ethernal Studio. These Terms & Conditions govern access to and use of our website, launcher, and game servers. By accessing or using any of our services, you declare that you have read, understood, and accepted to be bound by these Terms. Should you not agree with any of their provisions, you must refrain from using our services.',
        close: 'Close',
        sections: [
          {
            title: '1. Use of the Service',
            body: 'Ethernal Studio provides custom servers and experiences for Minecraft. The User undertakes to use the services in a lawful and diligent manner and in accordance with these Terms, refraining in particular from:',
            bullets: [
              'Using hacks, cheats, or any unauthorized third-party software that alters the normal operation of the game.',
              'Harassing, insulting, threatening, or otherwise harming other users.',
              'Attempting to gain unauthorized access to our servers, systems, or data, or circumventing the security measures in place.',
            ],
          },
          {
            title: '2. Accounts',
            body: 'Access to certain features may require a valid Minecraft account. The User shall be solely responsible for preserving the confidentiality of their credentials, as well as for all activities carried out through their account.',
          },
          {
            title: '3. Intellectual Property',
            body: 'All content, features, and functionality of the services are the exclusive property of Ethernal Studio and are protected by applicable intellectual and industrial property laws. Minecraft is a registered trademark of Mojang Studios, which is unaffiliated with Ethernal Studio.',
          },
          {
            title: '4. Purchases and Payments',
            body: 'The purchase of cosmetics, ranks, or other digital products shall be governed by our terms of sale. Unless otherwise required by law or expressly stated, all transactions are final and shall not be subject to refund.',
          },
          {
            title: '5. Limitation of Liability',
            body: 'To the maximum extent permitted by applicable law, Ethernal Studio shall not be liable for any indirect, incidental, special, or consequential damages arising from the use of, or the inability to use, the services.',
          },
          {
            title: '6. Modifications',
            body: 'Ethernal Studio reserves the right to modify these Terms at any time. Modifications shall take effect upon publication, and continued use of the services thereafter shall be deemed acceptance of the revised Terms.',
          },
          {
            title: '7. Contact',
            body: 'For any inquiries regarding these Terms & Conditions, the User may contact Ethernal Studio through our official contact form.',
          },
        ],
      },
      deactivated: {
        title: 'No Events Available',
        description: 'The launcher is temporarily deactivated for your account or there are no active events at the moment.',
        nextEventsTitle: 'Upcoming Events',
        nextEventsText: 'Stay tuned to our official channels for news about future events and server openings.',
        closeButton: 'Close Launcher',
        serviceStatus: 'Ethernal Service Status: Restricted Access',
      },
      accessDenied: 'ACCESS DENIED',
      securityStatus: 'Ethernal Security System: Account Restricted',
    },
  },
  es: {
    app: {
      title: 'Ethernal Client',
      subtitle: 'Launcher de Minecraft',
      loading: 'Cargando...',
      initializing: 'Inicializando Ethernal Client...',
      checkingUpdates: 'Verificando actualizaciones...',
      error: 'Error',
      success: 'Éxito',
      cancel: 'Cancelar',
      save: 'Guardar',
      delete: 'Eliminar',
      edit: 'Editar',
      create: 'Crear',
      refresh: 'Actualizar',
      search: 'Buscar',
      back: 'Atrás',
      close: 'Cerrar',
      autoUnbanTitle: 'Auto-Desbaneo',
      roleUpdatedTitle: 'Rol actualizado',
      roleUpdatedText: 'Tu rol ahora es {role}',
      autoUnbanSuccess: 'Has sido desbaneado correctamente.',
      processing: 'Procesando...',
    },
    nav: {
      home: 'Inicio',
      instances: 'Instancias',
      skins: 'Aspectos',
      settings: 'Configuración',
      userManagement: 'Gestión de Usuarios',
      backToInstances: 'Volver a Instancias',
      store: 'Tienda',
      users: 'Usuarios',
    },
    auth: {
      login: 'Iniciar Sesión',
      logout: 'Cerrar Sesión',
      loginWithMicrosoft: 'Iniciar sesión con Microsoft',
      opening: 'Abriendo...',
      code: 'Código',
      url: 'URL',
      ready: 'Listo',
      please: 'POR FAVOR',
      logIn: 'INICIA SESIÓN',
      withYourAccount: 'CON TU CUENTA',
      slideshow_tagline: 'EXPERIENCIA PREMIUM',
      slideshow_title: '¡Prepárate para entrar a<br />Ethernal Client!',
      slideshow_description: '¡Vive nuestros épicos eventos de Minecraft! Te esperan mods personalizados, software a medida y aventuras inolvidables.',
      welcomeBack: 'Bienvenido de nuevo',
      continueWithMicrosoftAccount: 'Continúa con tu cuenta de Microsoft para jugar y administrar tus instancias.',
      needHelpSigningIn: '¿Necesitas ayuda para iniciar sesión?',
      enterYourCode: 'Ingresa tu código',
      openLinkToComplete: 'Abre el enlace de abajo en tu navegador e ingresa el código para completar el inicio de sesión.',
      clickToCopy: 'Haz clic para copiar',
      iveEnteredTheCode: 'Ya ingresé el código',
      waitingForSignIn: 'Esperando inicio de sesión...',
      back: 'Atrás',
    },
    instances: {
      createInstance: 'Agregar Instancia',
      title: 'Instancias',
      subtitle: 'Administra tus instalaciones de Minecraft y modpacks.',
      searchingInstances: 'Buscando instancias...',
      loadingInstances: 'Cargando instancias...',
      noInstances: 'No se encontraron instancias',
      noInstancesDescription: 'Crea tu primera instancia para comenzar',
      searchPlaceholder: 'Buscar instancias...',
      refreshInstances: 'Actualizar',
      all: 'Todas',
      whitelistedOnly: 'Solo Whitelist',
      notWhitelisted: 'Sin Whitelist',
    },
    instanceList: {
      downloading: 'Descargando',
      loading: 'Cargando',
      play: 'Jugar',
      viewFolder: 'Ver Carpeta',
      manageMods: 'Gestionar Mods',
      updateConfig: 'Actualizar Config',
      edit: 'Editar',
      delete: 'Eliminar',
      noInstancesFound: 'No se encontraron instancias',
      noInstancesFoundDescription: 'No se encontraron instancias para "{searchQuery}"',
      useSearchBar: 'Usa la barra de búsqueda para encontrar instancias',
      editInstance: 'Editar Instancia',
      instanceName: 'Nombre de Instancia',
      instanceNamePlaceholder: 'Ingresa el nombre de la instancia...',
      minecraftVersion: 'Versión de Minecraft',
      minecraftVersionPlaceholder: 'Seleccionar versión...',
      useFabric: 'Usar Fabric',
      imageUrl: 'URL de Imagen',
      imageUrlPlaceholder: 'Ingresa la URL de la imagen...',
      visibility: 'Visibilidad',
      publicOption: 'Público',
      whitelistOption: 'Lista Blanca',
      whitelistUsernames: 'Nombres de Usuario en Lista Blanca',
      whitelistUsernamesPlaceholder: 'Ingresa nombres de usuario separados por comas...',
      cancel: 'Cancelar',
      save: 'Guardar',
      addMods: 'Agregar Mods',
      searchModsPlaceholder: 'Buscar mods...',
      searching: 'Buscando...',
      search: 'Buscar',
      downloads: 'descargas',
      followers: 'seguidores',
      gameVersions: 'Versiones del Juego',
      add: 'Agregar',
      noModsFound: 'No se encontraron mods para "{query}"',
      noModsFoundDescription: 'Prueba con un término de búsqueda diferente',
      searchModrinthMods: 'Buscar Mods de Modrinth',
      searchModrinthDescription: 'Buscar y agregar mods de Modrinth',
      manageModsTitle: 'Gestionar Mods',
      currentMods: 'Mods Actuales',
      jar: 'JAR',
      path: 'Ruta',
      size: 'Tamaño',
      modified: 'Modificado',
      remove: 'Eliminar',
      more: 'más',
      otherMods: 'otros',
      noModsInInstance: 'No hay mods en esta instancia',
      noModsInInstanceDescription: 'Agrega mods para comenzar',
      addModsTitle: 'Agregar Mods',
      uploadJarFiles: 'Subir Archivos JAR',
      filesSelected: 'archivos seleccionados',
      uploadMods: 'Subir Mods',
      searchModrinth: 'Buscar en Modrinth',
      searchModrinthDescription2: 'Buscar y agregar mods de Modrinth',
      searchModsButton: 'Buscar Mods',
      information: 'Información',
      modsAutoInstall: 'Los mods se instalarán automáticamente',
      onlyJarFiles: 'Solo se admiten archivos JAR',
      modrinthCompatible: 'Solo mods compatibles con Modrinth',
      minecraftVersionInfo: 'Versión de Minecraft',
      fabricLoader: 'Cargador de Fabric',
      updateConfigTitle: 'Actualizar Configuración',
      selectedInstance: 'Instancia Seleccionada',
      name: 'Nombre',
      id: 'ID',
      version: 'Versión',
      loader: 'Cargador',
      importantWarning: 'Advertencia Importante',
      warningDescription: 'Esto reemplazará todos los archivos de configuración en la instancia',
      warningPoint1: 'Haz una copia de seguridad de tu configuración actual antes de continuar',
      warningPoint2: 'Esta acción no se puede deshacer',
      warningPoint3: 'Asegúrate de que el archivo ZIP contenga la estructura correcta',
      selectZipFile: 'Seleccionar Archivo ZIP',
      fileSelected: 'Archivo Seleccionado',
      zipFormat: 'Formato ZIP',
      zipFormatDescription: 'El archivo ZIP debe contener:',
      zipFormatPoint1: 'carpeta config/ con archivos de configuración',
      zipFormatPoint2: 'carpeta mods/ con archivos de mods',
      zipFormatPoint3: 'Cualquier otro archivo necesario',
      updating: 'Actualizando...',
      updateConfigButton: 'Actualizar Configuración',
      pleaseSelectValidZip: 'Por favor selecciona un archivo ZIP válido',
      configUpdatedSuccessfully: 'Configuración actualizada exitosamente: {count} archivos',
      errorUpdatingConfig: 'Error actualizando configuración',
      errorUnknown: 'Error desconocido',
      deleteModConfirm: '¿Estás seguro de que quieres eliminar "{name}"?',
      modDeletedSuccessfully: 'Mod "{name}" eliminado exitosamente',
      errorDeletingMod: 'Error eliminando mod',
      modsUploadedSuccessfully: 'Mods subidos exitosamente: {count} archivos',
      errorUploadingMods: 'Error subiendo mods',
      pleaseDragOnlyJarFiles: 'Por favor, arrastra solo archivos .jar',
      pleaseDragOnlyZipMcpackFiles: 'Por favor, arrastra solo archivos .zip o .mcpack',
      resourcePacksUploadedSuccessfully: 'Resource packs subidos exitosamente: {count} archivos',
      errorUploadingResourcePacks: 'Error subiendo resource packs',
      resourcePacksUpdated: 'Lista de resource packs actualizada automáticamente',
      usersCount: 'Usuarios autorizados',
      noUsersAdded: 'Sin usuarios autorizados',
      manage: 'Gestionar',
      modDownloadedSuccessfully: 'Mod "{title}" descargado exitosamente a "{name}"',
      errorDownloadingMod: 'Error descargando mod',
      deleteInstanceConfirm: '¿Estás seguro de que quieres eliminar la instancia "{id}"?',
      deleteInstanceTitle: 'Eliminar instancia',
      deleteInstanceWarning: 'Esto eliminará permanentemente la instancia y todos sus archivos. Esta acción no se puede deshacer.',
      startingDownload: 'Iniciando descarga...',
      downloadingAssetsFirstTime: 'Descargando assets por primera vez...',
      loadingInstance: 'Cargando instancia...',
      verifyingInstance: 'Verificando instancia...',
      loadingConfiguration: 'Cargando configuración...',
      preparingFiles: 'Preparando archivos...',
      verifyingAssets: 'Verificando assets...',
      checkingAvailableMods: 'Verificando mods disponibles...',
      preparingMods: 'Preparando mods...',
      verifyingServer: 'Verificando servidor...',
      serverAvailable: 'Servidor disponible',
      serverProblems: 'Problemas detectados en el servidor',
      serverUnavailable: 'Servidor no disponible',
      startingModDownload: 'Iniciando descarga de mods...',
      loadingMods: 'Cargando mods...',
      modsDownloadedCorrectly: 'Mods descargados correctamente',
      tryingAlternativeMethod: 'Probando método alternativo...',
      modsDownloadedAlternative: 'Mods descargados usando método alternativo',
      errorInvalidParams: 'Parámetros inválidos',
      errorInstanceNotFound: 'Instancia no encontrada',
      errorServerError: 'Error del servidor',
      errorServerUnavailable: 'Servidor no disponible',
      errorModsNotDownloaded: 'Mods no descargados',
      finishingDownload: 'Finalizando descarga...',
      finishingLoad: 'Finalizando carga...',
      instanceReadyToPlay: 'Instancia lista para jugar',
      startingMinecraft: 'Iniciando Minecraft...',
      launchingMinecraft: 'Lanzando Minecraft...',
      minecraftStartedSuccessfully: 'Minecraft iniciado exitosamente',
      errorLaunchingMinecraft: 'Error lanzando Minecraft',
      createdBy: 'Creado por',
      whitelist: 'Lista Blanca',
      public: 'Público',
      playing: 'Jugando',
      modLoader: 'Mod Loader',
      visibilityLabel: 'Visibilidad',
      publicLabel: 'Público',
      whitelistLabel: 'Lista Blanca',
      fabricLabel: 'Fabric',
      imageUrlLabel: 'URL de imagen (opcional)',
      imageUrlSupport: 'Soporta PNG, JPG, GIF y URLs de Giphy',
      currentUrl: 'URL actual',
      refreshImage: 'Actualizar',
      editFabricLoader: 'Editar Fabric Loader',
      currentLoader: 'Loader Actual',
      syncMods: 'Sincronizar',
      cleaningConfigAndDownloadingMods: 'Limpiando configuración y descargando mods actualizados...',
      noLoaderDetected: 'No se detectó loader actual',
      loadingLoaders: 'Cargando loaders...',
      noLoadersAvailable: 'No hay loaders disponibles para esta versión',
      selectFabricLoader: 'Seleccionar Fabric Loader',
      updateLoader: 'Actualizar Loader',
      updatingLoader: 'Actualizando...',
      addModsToEncrypted: 'Agregar Mods',
      viewHiddenMods: 'Ver Mods Ocultos',
      instanceLabel: 'Instancia',
      versionLabel: 'Versión',
      stableLabel: 'Estable',
      allInstances: 'Todas las Instancias',
      whitelistedOnly: 'En Whitelist',
      notWhitelisted: 'Sin Whitelist',
    },
    instanceView: {
      modLoader: 'Mod Loader',
      visibility: 'Visibilidad',
      public: 'Público',
      whitelist: 'Lista Blanca',
      createdBy: 'Creado por',
    },
    instancePage: {
      back: 'Atrás',
      play: 'Jugar',
      console: 'Consola',
      mods: 'Mods',
      packs: 'Packs',
      screenshots: 'Capturas',
      info: 'Info',
      actions: 'Acciones',
      loadingLogs: 'Cargando logs...',
      noLogsAvailable: 'No hay logs disponibles aún. Los logs aparecerán cuando la instancia se ejecute.',
      errorLoadingLogs: 'Error cargando logs:',
      addModFiles: 'Agregar Archivos de Mods',
      image: 'Imagen',
      modName: 'Nombre del Mod',
      modVersion: 'Versión del mod',
      modSource: 'Fuente del mod',
      modAuthor: 'Autor',
      discoverMods: 'Descubrir Mods',
      packName: 'Nombre del Paquete',
      packVersion: 'Versión del paquete',
      packSource: 'Fuente del paquete',
      lastUpdated: 'Última actualización',
      loadingMods: 'Cargando mods...',
      noModsInInstance: 'No hay mods en esta instancia',
      loadingResourcePacks: 'Cargando paquetes de recursos...',
      noResourcePacksInInstance: 'No hay paquetes de recursos en esta instancia',
      resourcePacks: 'Paquetes de Recursos',
      resourcePacksComingSoon: 'Gestión de paquetes de recursos próximamente...',
      screenshotsGallery: 'Capturas',
      screenshotsComingSoon: 'Galería de capturas próximamente...',
      noScreenshots: 'No se encontraron capturas',
      viewFolder: 'Ver Carpeta',
      select: 'Seleccionar Todo',
      deselectAll: 'Deseleccionar Todo',
      sortAndRename: 'Ordenar y Renombrar',
      delete: 'Eliminar',
      cancel: 'Cancelar',
      confirmDelete: 'Confirmar Eliminación',
      confirmDeleteMessage: '¿Estás seguro de que quieres eliminar {count} captura(s)?',
      screenshotsDeleted: 'Capturas eliminadas exitosamente',
      errorDeleting: 'Error eliminando capturas',
      errorRenaming: 'Error renombrando',
      errorOpeningFolder: 'Error abriendo carpeta',
      sortByName: 'Ordenar por Nombre',
      sortByDate: 'Ordenar por Fecha',
      ascending: 'Ascendente',
      descending: 'Descendente',
      rename: 'Renombrar',
      newName: 'Nuevo nombre',
      save: 'Guardar',
      screenshotRenamed: 'Captura renombrada exitosamente',
      saveToFolder: 'Guardar en Carpeta',
      selectDestinationFolder: 'Seleccionar Carpeta Destino',
      screenshotsSaved: '{count} captura(s) guardada(s) exitosamente',
      errorSavingScreenshots: 'Error guardando capturas',
      copyScreenshot: 'Copiar imagen',
      screenshotCopied: 'Imagen copiada al portapapeles',
      errorCopyingScreenshot: 'Error al copiar la imagen',
      saveScreenshot: 'Guardar screenshot',
      errorSavingScreenshot: 'Error al guardar la imagen',
      minecraft: 'Minecraft',
      version: 'Versión',
      intermediaryMappings: 'Mapeos Intermediarios',
      lwjgl3: 'LWJGL 3',
      modLoader: 'Cargador de Mods',
      loader: 'Cargador',
      loaderVersion: 'Versión del Cargador',
      loading: 'Cargando...',
      java: 'Java',
      installationDirectory: 'Directorio de Instalación',
      javaPath: 'Automático',
      javaSourceSettings: 'Elegido en Ajustes',
      javaSourceAuto: 'Automático',
      javaSourceInternal: 'Java propio del launcher',
      javaPendingInstall: 'Se instalará al jugar',
      javaSettingsIgnored: 'Ajustes tiene Java {saved} guardado, pero esta versión necesita Java {needed}. Se usa otro automáticamente.',
      javaSettingsUnusable: 'El Java guardado en Ajustes no se puede usar (no existe o no es de 64 bits). Se usa otro automáticamente.',
      memoryAllocations: 'Asignación de Memoria',
      memory: 'Memoria',
      mb: 'MB',
      errorSavingMemory: 'Error guardando memoria:',
      memorySaved: 'Configuración de memoria guardada',
      memorySavedLocal: 'Configuración de memoria guardada localmente',
      singleplayer: 'Un jugador',
      instanceControls: 'Controles de la instancia',
      instanceControlsSaved: 'Controles de la instancia guardados',
      instanceControlsSaveError: 'No se pudieron guardar los controles de la instancia:',
      captureMetadataEnabled: 'Agregar metadatos a capturas externas',
      captureMetadataEnabledDesc: 'Para esta instancia, identificar imágenes y videos locales con el jugador de la sesión. Se aplica a todos los jugadores en unos segundos, incluso con el juego abierto. No se suben archivos. F2 sigue a cargo de Ethernal Watermark.',
      blockSingleplayer: 'Bloquear un jugador',
      blockSingleplayerDesc: 'Los jugadores no pueden abrir ni crear mundos locales en esta instancia.',
      disableModsSingleplayer: 'Apagar los mods en un jugador',
      disableModsSingleplayerDesc: 'En un mundo local los mods dejan de actuar, salvo los que el juego necesita (Fabric API, mods de rendimiento). Al activarlo surte efecto al instante, incluso con el juego abierto. Si lo desactivas mientras alguien está en un mundo, los mods vuelven cuando salga de ese mundo.',
      singleplayerSaved: 'Ajustes de un jugador guardados',
      singleplayerSaveError: 'No se pudieron guardar los ajustes de un jugador:',
      singleplayerUnsupported: 'Esta versión de Minecraft aún no admite el control de un jugador (solo 1.21.1 y 26.3).',
      errorUpdatingLoader: 'Error actualizando Fabric Loader:',
      errorLoadingLoaders: 'Error cargando loaders:',
      loaderUpdated: 'Fabric Loader actualizado:',
      modpack: 'Modpack',
      vanilla: 'Vanilla',
      unknown: 'Desconocido',
      local: 'Local',
      nA: 'N/A',
      uploadModFiles: 'Subir Archivos de Mods',
      dragDropJarFiles: 'Arrastra y suelta archivos .jar aquí',
      clickToSelectFiles: 'o haz clic para seleccionar archivos',
      filesSelectedCount: 'Archivos seleccionados ({count}):',
      uploading: 'Subiendo...',
      uploadMods: 'Subir mods',
      uploadResourcePacks: 'Subir Resource Packs',
      dragDropZipMcpackFiles: 'Arrastra y suelta archivos .zip o .mcpack aquí',
      uploadResourcePacksButton: 'Subir resource packs',
      filesSelected: 'Archivos seleccionados ({count}):',
      modDeleted: 'Mod eliminado',
      modsDeletedSuccessfully: '{count} mods eliminados exitosamente',
      deleteSelected: 'Eliminar Seleccionados',
      downloadSelected: 'Descargar Seleccionados',
      selectDownloadFolder: 'Seleccionar Carpeta de Descarga',
      modSelected: 'mod seleccionado',
      modsSelected: 'mods seleccionados',
      errorDeletingMod: 'Error eliminando mod',
      errorDeletingSomeMods: 'Error eliminando algunos mods',
      modsDownloadedSuccessfully: '{count} mods descargados exitosamente',
      errorDownloadingSomeMods: 'Error descargando algunos mods',
      removeMod: 'Eliminar Mod',
      enabled: 'Activado',
      preparingDownload: 'Preparando descarga...',
      modDownloaded: 'Mod descargado exitosamente',
    },
    modSearch: {
      title: 'Agregar Mods',
      searchPlaceholder: 'Buscar mods...',
      searching: 'Buscando...',
      noResults: 'No se encontraron mods',
      addMod: 'Agregar Mod',
      downloading: 'Descargando...',
    },
    modManagement: {
      title: 'Gestionar Mods',
      currentMods: 'Mods Actuales',
      noMods: 'No hay mods en esta instancia',
      removeMod: 'Eliminar Mod',
      uploadMods: 'Subir Mods',
      searchModrinth: 'Buscar en Modrinth',
    },
    downloadModal: {
      downloading: 'Descargando contenido...',
      completed: 'Descarga completada',
      error: 'Error',
      close: 'Cerrar',
      forceTerminate: 'FORZAR TERMINAR',
      back: 'Volver',
      expand: 'Ampliar',
      cancel: 'Cancelar',
      cancelling: 'Cancelando...',
    },
    instanceCreator: {
      title: 'Creador de Instancias',
      name: 'Nombre',
      namePlaceholder: 'Nombre de la instancia',
      version: 'Versión',
      selectVersion: 'Seleccionar Versión',
      fabric: 'Fabric',
      imageUrl: 'URL de la Imagen',
      imageUrlPlaceholder: 'Ingresa la URL de la imagen...',
      visibility: 'Visibilidad',
      visibilityPublic: 'Público',
      visibilityWhitelist: 'Whitelist',
      pleaseCompleteFields: 'Por favor completa todos los campos requeridos',
      creatingInstance: 'Creando instancia...',
      errorCreatingInstance: 'Error creando instancia',
      configuringFabric: 'Configurando Fabric...',
      basicInstanceCreated: 'Instancia básica creada',
      loadingVersions: 'Cargando versiones...',
      searchingMods: 'Buscando en Modrinth...',
      searchMods: 'Buscar',
      searchModsPlaceholder: 'Buscar mods...',
      searchResults: 'Resultados de Búsqueda',
      selectedMods: 'Mods Seleccionados',
      modFiles: 'Archivos de Mod (.jar)',
      configFiles: 'Archivos de Configuración',
      assetFiles: 'Assets/Otros Archivos',
      filesSelected: 'archivos seleccionados',
      finalizeInstance: 'Finalizar Instancia',
      createWithFiles: 'Crear con Archivos',
      instanceCreated: 'Instancia Creada',
      editConfiguration: 'Volver a Edición Básica',
      instanceId: 'ID de Instancia',
      instanceIdPlaceholder: 'Ingresa un ID único para la instancia...',
      instanceIdDescription: 'Identificador único de esta instancia (solo letras, números y guiones)',
      minecraftVersion: 'Versión de Minecraft',
      publicDescription: 'Disponible para todos',
      whitelistDescription: 'Solo para usuarios autorizados',
      editInstance: 'Editar Instancia',
      saveInstance: 'Guardar Instancia',
      uploadingImage: 'Subiendo imagen...',
      clickToUpload: 'Haz clic para subir imagen',
      latestLabel: 'Última',
      fabricLoader: 'Cargador Fabric',
      loadingLoaders: 'Cargando cargadores...',
      unauthorizedAccess: 'No tienes permisos para editar esta instancia.',
      imageUploadError: 'Error subiendo la imagen',
      step1Title: 'Configuración de la Instancia',
      step2Title: 'Añadir Mods desde Modrinth',
      step3Title: 'Subir Archivos Locales (Avanzado)',
      authorizedUsers: 'Usuarios Autorizados',
      authorizedUsersPlaceholder: 'usuario1, usuario2, ...',
      createInstance: 'Crear Instancia',
      useFabric: 'Usar Fabric Loader (Recomendado)',
      noCategory: 'Sin Categoría',
      manageWhitelist: 'Gestionar Whitelist',
      usersCount: 'Usuarios autorizados',
      userAlreadyExists: 'El usuario ya está en la lista',
      addUsernamePlaceholder: 'Añadir nombre de usuario...',
      searchUsersPlaceholder: 'Buscar usuarios registrados...',
      registeredUsers: 'Usuarios registrados',
      noRegisteredUsers: 'No hay usuarios registrados disponibles',
      add: 'Añadir',
      noUsersFound: 'No se han encontrado usuarios',
      noUsersAdded: 'Sin usuarios autorizados',
      manage: 'Gestionar',
      accessManagement: 'Gestión de Acceso',
      instanceSecurity: 'Seguridad de la instancia',
      emptyList: 'Lista vacía',
      removeUser: 'Quitar jugador',
      whitelistByRole: 'Por rol',
      whitelistRoleBetatesterLabel: 'Betatester',
      whitelistRoleBetatesterHint: 'Habilita el acceso a todos los usuarios con el rol Betatester, automáticamente.',
      compressingImage: 'Comprimiendo imagen...',
      imageTooLarge: 'La imagen es demasiado grande. Por favor, usa una URL externa o una imagen más pequeña.',
      compressionError: 'Error al comprimir la imagen: {error}',
      savingChanges: 'Guardando cambios...',
      dataTooLarge: 'Los datos son demasiado grandes para enviar.',
      saveError: 'Error al guardar los cambios',
      saveSuccess: 'Cambios guardados exitosamente',
      createSuccess: 'Instancia creada exitosamente',
      uploadingImageStatus: 'Subiendo imagen...',
      localImageWarning: 'Usando imagen local (data URL). Subida al servidor no disponible.',
      readError: 'Error al leer el archivo',
      uploadError: 'Error al subir la imagen',
      finalizingInstance: 'Finalizando instancia...',
      finalizeSuccess: 'Instancia finalizada exitosamente',
      finalizeError: 'Error al finalizar la instancia: {error}',
      creatingAndUploading: 'Creando instancia y subiendo archivos...',
      createAndUploadSuccess: 'Instancia creada y archivos subidos exitosamente',
      error: 'Error',
      player: 'Jugador',
    },
    settings: {
      title: 'Configuración',
      subtitle: 'Configura tu launcher',
      general: 'General',
      language_title: 'Idioma',
      appearance_title: 'Apariencia',
      themeGlass: 'Cristal',
      themeGlass_desc: 'Superficies translúcidas sobre un fondo con luz.',
      themeSolid: 'Clásico',
      themeSolid_desc: 'Negro plano, sin transparencias ni desenfoque.',
      halloween_badge: 'Especial Halloween',
      halloween_click_treat: '¡Feliz Halloween! Haz clic para truco o trato',
      selectLanguage: 'Seleccionar Idioma',
      java: 'Java',
      javaConfig: 'Configuración de Java',
      autoDetect: 'Detección Automática',
      javaPath: 'Ruta de Java',
      selectJava: 'Seleccionar Java...',
      detectedInstallations: 'Instalaciones de Java detectadas',
      noJavaDetected: 'No se detectaron instalaciones de Java',
      memory: 'Memoria',
      minMemory: 'Memoria Mínima',
      maxMemory: 'Memoria Máxima',
      save: 'Guardar',
      cancel: 'Cancelar',
      saving: 'Guardando...',
      saved: 'Guardado',
      configSavedSuccessfully: 'Configuración guardada exitosamente',
      errorSaving: 'Error guardando configuración',
      loadingConfig: 'Cargando configuración...',
      errorLoadingConfig: 'Error cargando configuración',
      autoCalculate: 'Calcular Automáticamente',
      calculateOptimal: 'Calcular Óptimo',
      advancedConfig: 'Opciones Avanzadas',
      customJavaArgs: 'Argumentos Java Personalizados',
      customGameArgs: 'Argumentos de Juego Personalizados',
      jvmArgs: 'Argumentos JVM',
      jvmArgsPlaceholder: 'Ingresa argumentos JVM...',
      gameArgs: 'Argumentos del Juego',
      gameArgsPlaceholder: 'Ingresa argumentos adicionales del juego...',
      availableRAM: 'RAM Disponible',
      backgroundAnimation: 'Animación del Fondo',
      backgroundAnimationTitle: 'Animaciones del Fondo',
      backgroundAnimationDescription: 'Activa o desactiva la animación del fondo para mejorar el rendimiento',
      animatedBackground: 'Fondo Animado',
      customization: 'Personalización',
      selectTheme: 'Seleccionar Tema',
      themeGray: 'Negro',
      themeMint: 'Menta',
      themePink: 'Rosa',
      themePurple: 'Púrpura',
      themeOrange: 'Naranja',
      themeCyan: 'Cian',
      themeOled: 'OLED',
      closeLauncherOnLaunch: 'Cerrar Launcher al Lanzar',
      closeLauncherOnLaunchDescription: 'Cerrar automáticamente el launcher cuando se inicie Minecraft',
      captureMetadata: 'Metadatos de capturas externas',
      captureMetadataDescription: 'Los metadatos están activados por defecto. El administrador puede desactivarlos por instancia, junto a los controles de un jugador. Estas opciones locales configuran las carpetas. No se suben imágenes ni videos ni se guardan en una biblioteca adicional.',
      captureMetadataScope: 'PNG/JPEG y MP4/MOV/MKV/WebM finalizados en las carpetas detectadas mientras Minecraft está abierto. Incluye capturas ajenas al juego guardadas allí; no se verifica el contenido. F2 lo maneja Ethernal Watermark. No cubre el portapapeles, subidas directas de Gyazo ni contenedores de video fragmentados/en vivo. Las carpetas se aplican al próximo inicio del juego. Desactivar metadatos para una instancia no elimina las etiquetas anteriores.',
      captureDirectories: 'Carpetas adicionales (rutas absolutas, una por línea; incluye hasta 3 niveles de subcarpetas)',
      captureVideoReady: 'El editor nativo de Bigotes está integrado en el launcher. No requiere descargas adicionales.',
      captureVideoMissing: 'Esta compilación no incluye el soporte nativo de metadatos de video de Bigotes. PNG/JPEG siguen disponibles.',
      captureChecking: 'Comprobando carpetas de capturas y soporte nativo de video…',
      captureDetectedDirectories: 'Carpetas de capturas detectadas',
      enableDevTools: 'Habilitar Herramientas de Desarrollo',
      enableDevToolsDescription: 'Habilitar herramientas adicionales para depurar el launcher.',
      assignedMemory: 'Memoria asignada',
      memoryConfig: 'Configuración de Memoria',
      minimum: 'Mínimo',
      maximum: 'Máximo',
      recommendations: '💡 Recomendaciones',
      recommendation1: 'Para versiones 1.17+: Mínimo 3GB, Máximo 6-8GB',
      recommendation2: 'Para versiones 1.16-: Mínimo 2GB, Máximo 4GB',
      recommendation3: 'No asignes más del 75% de tu RAM total',
      recommendation4: 'Deja al menos 2GB libres para el sistema',
      recommendedConfig: 'Configuración Recomendada',
      logout: 'Cerrar Sesión',
      general_desc: 'Configura las preferencias básicas de la aplicación.',
      javaConfig_desc: 'Gestiona la ejecución de Java y los ajustes de memoria.',
      javaRecommended: 'Se recomienda usar Java 21 para mejor compatibilidad.',
      changesDiscarded: 'Cambios descartados',
      memoryAllocation: 'Asignación de Memoria',
      autoCalculate_desc: 'Recomendado para estabilizar el rendimiento',
      totalRamDetected: 'Memoria RAM total detectada en tu PC:',
      memory_desc: 'Configuración de Memoria'
    },
    userManagement: {
      title: 'Gestión de Usuarios',
      managementSubtitle: 'Gestiona los usuarios y roles de la plataforma',
      users: 'Usuarios',
      role: 'Rol',
      admin: 'Administrador',
      staff: 'Equipo',
      user: 'Usuario',
      permissions: 'Permisos',
      canCreateInstances: 'Puede Crear Instancias',
      canManageUsers: 'Puede Gestionar Usuarios',
      update: 'Actualizar',
      updating: 'Actualizando...',
      updated: 'Actualizado',
      error: 'Error',
      allRoles: 'Todos los roles',
      usersLabel: 'Usuarios',
      staffLabel: 'Equipo',
      administratorsLabel: 'Administradores',
      betatesterLabel: 'Betatesters',
      bannedLabel: 'Baneados',
      all: 'Todos',
      searchHint: 'Buscar usuarios...',
      reloadBtn: 'Recargar usuarios',
      btnOpenLauncher: 'Abrir Launcher',
      btnCloseLauncher: 'Cerrar Launcher',
      tipOpenLauncher: 'Activar a todos los usuarios',
      tipCloseLauncher: 'Cerrar launcher para todos los no-admins',
      tipAlreadyOpen: 'El launcher ya está abierto para todos',
      tipAlreadyClosed: 'El launcher ya está cerrado',
      history: 'Historial',
      temporal: 'Timeline',
      security: 'Seguridad',
      registeredMember: 'Miembro Registrado',
      activityStatus: 'Estado de Actividad',
      noActivity: 'Sin actividad previa',
      userProfile: 'Perfil de Usuario',
      globalStatus: 'Estatus Global',
      activeIdentity: 'Identidad Activa',
      inactiveIdentity: 'Identidad Inactiva',
      restricted: 'Restringido',
      cleanAccount: 'Cuenta Limpia',
      whitelists: 'Suscripciones',
      instances: 'Suscritos',
      noAdditionalAccess: 'No se detectaron accesos adicionales',
      controlPanel: 'Control Administrativo',
      adminHierarchy: 'Seguridad de Rango - Nivel 1',
      manageRole: 'Editar Rango',
      unban: 'Revocar Ban',
      sanction: 'Banear',
      suspend: 'Suspender Acceso',
      reactivate: 'Reactivar Cuenta',
      unknown: 'Desconocido',
      roleUser: 'Usuario',
      roleStaff: 'Equipo',
      roleAdmin: 'Administrador',
      roleBetatester: 'Betatester',
      lastAccess: 'Últ. acceso',
      noUsersFound: 'No se encontraron usuarios',
      adjustFilters: 'Intenta ajustar los filtros de búsqueda o cambiar la pestaña de roles para ver más resultados.',
      noUsersRegistered: 'Aún no hay usuarios registrados en el sistema.',
      btnEditRole: 'Editar Rol',
      btnDeactivateUser: 'Desactivar Usuario',
      btnActivateUser: 'Activar Usuario',
      btnUnbanUser: 'Desbanear Usuario',
      btnBanUser: 'Banear Usuario',
      changeAccessRole: 'CAMBIAR ROL DE ACCESO',
      btnSave: 'GUARDAR',
      btnCancel: 'CANCELAR',
      btnConfirm: 'CONFIRMAR',
      banUserTitle: 'Banear Usuario',
      confirmBanUser: '¿Confirmas el baneo para {gamertag}? Perderá el acceso de forma inmediata.',
      banReasonLabel: 'Motivo del Baneo',
      banReasonPlaceholder: 'Escribe la razón aquí...',
      defaultBanReason: 'Se han infringido las normas de la comunidad',
      openLauncherTitle: 'Abrir Launcher',
      openLauncherSubtitle: 'Habilitarás el acceso para todos los usuarios.',
      openLauncherConfirm: '¿Estás seguro de que quieres <span class="text-white font-semibold">abrir el launcher para todos</span> los usuarios? Esto les permitirá entrar al launcher de inmediato.',
      btnOpenForAll: 'Abrir para Todos',
      shutDownLauncher: 'Cerrar Launcher',
      securityMeasure: 'Medida de Seguridad',
      lockAccessWarning: 'Esto <span class="text-red-400 font-black">bloqueará el acceso</span> de inmediato a todos los usuarios que no sean administradores. ¿Deseas continuar?',
      statusUpdatedTitle: 'Estado Actualizado',
      userStatusSuccess: 'El usuario {gamertag} ha sido {status} correctamente.',
      userBannedTitle: 'Usuario Baneado',
      userBannedSuccess: '{gamertag} ha sido baneado correctamente.',
      userUnbannedTitle: 'Usuario Desbaneado',
      userUnbannedSuccess: '{gamertag} ha sido desbaneado correctamente.',
      actionCompletedTitle: 'Acción Completada',
      usersCountActionSuccess: '{count} usuarios han sido {status} exitosamente.',
      errorTitle: 'Error',
      errorActionFailed: 'No se pudo {action} a los usuarios.',
      timeAgoYears: 'hace {n} años',
      timeAgoMonths: 'hace {n} meses',
      timeAgoDays: 'hace {n} días',
      timeAgoHours: 'hace {n} horas',
      timeAgoMinutes: 'hace {n} minutos',
      timeAgoSeconds: 'hace unos segundos',
      errorLoadingUsers: 'Error al cargar usuarios del servidor.',
      errorUpdatingRole: 'Error al actualizar el rol del usuario.',
      errorChangingStatus: 'Error al cambiar el estado de acceso.',
      status: 'Estado',
    },
    languageSelector: {
      title: 'Bienvenido a Ethernal Client',
      subtitle: 'Selecciona tu idioma preferido',
      selectLanguage: 'Seleccionar Idioma',
      english: 'Inglés',
      spanish: 'Español',
      continue: 'Continuar',
      rememberChoice: 'Recordar mi elección',
    },
    skins: {
      title: 'Aspectos',
      dragToRotate: 'Arrastra para rotar',
      applySkin: 'Aplicar skin',
      changeCape: 'Cambiar capa',
      savedSkins: 'Aspectos guardados',
      addSkin: 'Agregar skin',
      dropSkinHere: 'Suelta la skin aquí',
      edit: 'Editar',
      editSkin: 'Editar skin',
      deleteSkin: 'Eliminar',
      deleteSkinConfirm: '¿Estás seguro de que quieres eliminar esta skin?',
      name: 'Nombre',
      skinName: 'Nombre de la skin',
      skinNamePlaceholder: 'Nombre de la skin',
      armStyle: 'Estilo de brazos',
      wide: 'Wide',
      slim: 'Slim',
      cape: 'Capa',
      noCape: 'Sin capa',
      cancel: 'Cancelar',
      save: 'Guardar',
      skinAppliedSuccessfully: 'Skin aplicada exitosamente',
      skinAppliedDescription: 'La skin se ha aplicado correctamente a tu cuenta de Minecraft',
      capeAppliedSuccessfully: 'Capa aplicada exitosamente',
      capeDeactivated: 'Capa desactivada',
      waitAMoment: 'Espera un momento',
      cooldownActive: 'Por favor espera {seconds} segundos antes de cambiar de nuevo',
      permissionError: 'Error de permisos',
      permissionErrorDescription: 'No se tienen permisos para cambiar la skin. Verifica que tu sesión de Minecraft esté activa.',
      errorApplyingSkin: 'Error aplicando skin',
      errorApplyingCape: 'Error aplicando capa',
      invalidFile: 'Archivo inválido',
      invalidFileDescription: 'Por favor arrastra un archivo de imagen válido (PNG, JPG, etc.)',
      errorProcessingFile: 'Error al procesar el archivo',
      errorReadingFile: 'Error al leer el archivo',
      duplicateSkin: 'Skin duplicada',
      duplicateSkinDescription: 'Esta skin ya está guardada',
      changeCapeTitle: 'Cambiar capa',
      selectCape: 'Seleccionar capa',
      applyCape: 'Aplicar capa',
      deactivateCape: 'Desactivar capa',
      yourCapes: 'Tus capas',
      currentSkin: 'Skin Actual',
      mySkins: 'Mis Skins',
      uploadSkin: 'Subir Skin',
      pngUpTo64: 'PNG hasta 64x64',
      active: 'Activa',
      select: 'Seleccionar',
      ethernalCapes: 'Capas de Ethernal',
      noCapesYet: 'Aún no tienes capes.',
      redeemAt: 'Canjea un código en',
    },
    updater: {
      title: 'Actualización Disponible',
      subtitle: 'Hay una nueva versión disponible',
      checking: 'Verificando actualizaciones...',
      updateAvailable: 'Actualización Disponible',
      downloading: 'Descargando',
      installing: 'Instalando actualización...',
      completed: 'Actualización completada',
      skip: 'Omitir',
      update: 'Actualizar',
      download: 'Descargar',
      currentVersion: 'Versión Actual',
      newVersion: 'Nueva Versión',
      size: 'Tamaño',
      releaseNotes: 'Notas de Lanzamiento',
      progress: 'Progreso',
      restarting: 'El launcher se reiniciará automáticamente cuando termine de instalarse la actualización',
      error: 'Error',
      success: 'Actualización Exitosa',
      retry: 'Reintentar',
      continue: 'Continuar',
    },
    store: {
      title: 'Tienda de Mods Ethernal',
      subtitle: 'Mods exclusivos y utilidades',
      featured: 'Mods Destacados',
      categories: {
        all: 'Todos',
        optimization: 'Optimización',
        utility: 'Utilidad',
        content: 'Contenido',
        visual: 'Visual',
      },
      items: {
        buy: 'Comprar',
        price: 'Precio',
        owned: 'Adquirido',
        viewDetails: 'Ver Detalles',
      },
      cart: {
        title: 'Tu Carrito',
        empty: 'El carrito está vacío',
        checkout: 'Pagar',
        total: 'Total',
      },
    },
    banned: {
      title: 'Has sido baneado',
      rulesTitle: 'Normas de la Comunidad',
      rulesIntro: 'Bienvenid@ a la comunidad de Ethernal Studio. Estas normas están diseñadas para garantizar que todos disfruten de una experiencia positiva, segura y divertida.',
      respectTitle: 'Respeto y Convivencia',
      respectPoint1: '<strong>Trata a todos con respeto.</strong> No toleramos el acoso, la discriminación, el bullying ni los insultos de ningún tipo. Esto incluye comentarios ofensivos sobre raza, género, orientación sexual, religión, discapacidad o cualquier característica personal.',
      respectPoint2: '<strong>Comunicación apropiada.</strong> Mantén un lenguaje respetuoso en el chat, voz y cualquier medio de comunicación. Evita el spam, las mayúsculas excesivas y el contenido inapropiado.',
      respectPoint3: '<strong>Resolución de conflictos.</strong> Si tienes un problema con otro jugador, contacta a un moderador en lugar de confrontarlo públicamente.',
      fairPlayTitle: 'Juego Limpio',
      fairPlayPoint1: '<strong>Prohibido hacer trampa.</strong> No se permite el uso de hacks, mods no autorizados, exploits de bugs o cualquier ventaja injusta. El juego limpio es fundamental para todos.',
      fairPlayPoint2: '<strong>No al griefing.</strong> Está prohibido destruir, robar o sabotear las construcciones y pertenencias de otros jugadores sin permiso explícito, excepto en eventos PvP designados.',
      fairPlayPoint3: '<strong>Respeta las reglas del evento.</strong> Cada evento tiene sus propias reglas específicas. Asegúrate de leerlas y seguirlas cuidadosamente.',
      eventsTitle: 'Participación en Eventos',
      eventsPoint1: '<strong>Puntualidad.</strong> Intenta llegar a tiempo a los eventos. Si sabes que llegarás tarde o no podrás asistir, avisa con anticipación cuando sea posible.',
      eventsPoint2: '<strong>Sigue las instrucciones del staff.</strong> Los moderadores y organizadores están para ayudar. Respeta sus decisiones y orientaciones durante los eventos.',
      eventsPoint3: '<strong>Participa de buena fe.</strong> Ven a divertirte y contribuir a la experiencia positiva de todos. No intentes arruinar la experiencia de otros participantes.',
      securityTitle: 'Seguridad y Privacidad',
      securityPoint1: '<strong>Protege tu información personal.</strong> No compartas ni solicites información personal como dirección, número de teléfono, escuela o apellidos completos.',
      securityPoint2: '<strong>Reporta comportamientos preocupantes.</strong> Si ves algo que te preocupa, especialmente relacionado con la seguridad de menores, repórtalo inmediatamente al staff.',
      securityPoint3: '<strong>Cuentas personales.</strong> No compartas tu cuenta de Minecraft con otros. Eres responsable de toda actividad en tu cuenta.',
      forbiddenTitle: 'Contenido Prohibido',
      forbiddenIntro: 'Está estrictamente prohibido:',
      forbiddenPoint1: 'Contenido sexual, violento o perturbador',
      forbiddenPoint2: 'Apología del odio o violencia',
      forbiddenPoint3: 'Promoción de actividades ilegales',
      forbiddenPoint4: 'Venta o intercambio de cuentas',
      forbiddenPoint5: 'Publicidad o promoción no autorizada',
      forbiddenPoint6: 'Compartir información falsa o engañosa',
      consequencesTitle: 'Consecuencias',
      consequencesText: 'Las violaciones pueden resultar en:<ul class="list-disc list-inside mt-2 space-y-1"><li><strong>Advertencia verbal</strong> por infracciones menores o primera vez</li><li><strong>Kick temporal</strong> del servidor o evento</li><li><strong>Suspensión temporal</strong> de la comunidad (días o semanas)</li><li><strong>Ban permanente</strong> por infracciones graves o reincidencia</li></ul><p class="mt-2">Las decisiones del staff son finales. Puedes apelar decisiones graves contactando a la administración a través de los canales oficiales.</p>',
      reportTitle: 'Reporte de Problemas',
      reportIntro: 'Si experimentas o presencias alguna violación de estas normas:',
      reportPoint1: '1. Documenta lo sucedido (capturas de pantalla, hora, jugadores involucrados)',
      reportPoint2: '2. Contacta a un moderador disponible',
      reportPoint3: '3. Envía un reporte formal a través de nuestro sistema de tickets',
      reportPoint4: '4. No tomes justicia por tu cuenta',
      communityTitle: 'Construyamos Juntos',
      communityText: 'Nuestra comunidad es lo que hacemos de ella. Apreciamos tu compromiso con estas normas y tu contribución para crear un ambiente acogedor para todos los jugadores.',
      communityClosing: '¡Diviértete, juega limpio y sé amable!',
      footer: 'Última actualización: Enero 2026. El staff se reserva el derecho de actualizar estas normas según sea necesario.',
      reasonDefault: 'Se han infringido las normas de la comunidad.',
      accountSuspendedDescription: 'Tu cuenta ha sido suspendida temporalmente por infringir nuestras normas de comunidad.',
      reasonLabel: 'RAZÓN:',
      iUnderstand: 'ENTENDIDO',
      continue: 'CONTINUAR',
      viewTerms: 'Ver Términos y Condiciones',
      terms: {
        title: 'Términos y Condiciones',
        lastUpdated: 'Última actualización: 13 de Diciembre de 2025',
        intro: 'Bienvenido a Ethernal Studio. Los presentes Términos y Condiciones regulan el acceso y la utilización de nuestro sitio web, launcher y servidores de juego. Al acceder o utilizar cualquiera de nuestros servicios, usted declara haber leído, comprendido y aceptado quedar vinculado por los presentes Términos. En caso de no estar conforme con cualquiera de sus disposiciones, deberá abstenerse de utilizar nuestros servicios.',
        close: 'Cerrar',
        sections: [
          {
            title: '1. Uso del Servicio',
            body: 'Ethernal Studio proporciona servidores y experiencias personalizadas para Minecraft. El Usuario se compromete a utilizar los servicios de manera lícita, diligente y conforme a los presentes Términos, absteniéndose en particular de:',
            bullets: [
              'Emplear hacks, trampas o cualquier software de terceros no autorizado que altere el funcionamiento normal del juego.',
              'Acosar, injuriar, amenazar o perjudicar de cualquier forma a otros usuarios.',
              'Intentar obtener acceso no autorizado a nuestros servidores, sistemas o datos, así como eludir las medidas de seguridad establecidas.',
            ],
          },
          {
            title: '2. Cuentas',
            body: 'El acceso a determinadas funcionalidades podrá requerir una cuenta de Minecraft válida. El Usuario será el único responsable de preservar la confidencialidad de sus credenciales, así como de cuantas actividades se realicen a través de su cuenta.',
          },
          {
            title: '3. Propiedad Intelectual',
            body: 'La totalidad del contenido, características y funcionalidades de los servicios constituyen propiedad exclusiva de Ethernal Studio y se encuentran protegidos por la legislación aplicable en materia de propiedad intelectual e industrial. Minecraft es una marca registrada de Mojang Studios, ajena a Ethernal Studio.',
          },
          {
            title: '4. Compras y Pagos',
            body: 'La adquisición de cosméticos, rangos u otros productos digitales se regirá por nuestras condiciones de venta. Salvo disposición legal en contrario o indicación expresa, todas las transacciones tendrán carácter definitivo y no serán objeto de reembolso.',
          },
          {
            title: '5. Limitación de Responsabilidad',
            body: 'En la máxima medida permitida por la legislación aplicable, Ethernal Studio no será responsable de los daños indirectos, incidentales, especiales o consecuentes que pudieran derivarse del uso o de la imposibilidad de uso de los servicios.',
          },
          {
            title: '6. Modificaciones',
            body: 'Ethernal Studio se reserva el derecho de modificar los presentes Términos en cualquier momento. Las modificaciones surtirán efecto desde su publicación, entendiéndose que el uso continuado de los servicios con posterioridad a las mismas implica la aceptación de los Términos revisados.',
          },
          {
            title: '7. Contacto',
            body: 'Para cualquier consulta relativa a los presentes Términos y Condiciones, el Usuario podrá dirigirse a Ethernal Studio a través de nuestro formulario de contacto oficial.',
          },
        ],
      },
      deactivated: {
        title: 'No hay Eventos Disponibles',
        description: 'El launcher está temporalmente desactivado para tu cuenta o no hay eventos activos en este momento.',
        nextEventsTitle: 'Próximos Eventos',
        nextEventsText: 'Mantente atento a nuestros canales oficiales para noticias sobre futuros eventos y aperturas del servidor.',
        closeButton: 'Cerrar Launcher',
        serviceStatus: 'Estado del Servicio de Ethernal: Acceso Restringido',
      },
      accessDenied: 'ACCESO DENEGADO',
      securityStatus: 'Sistema de Seguridad de Ethernal: Cuenta Restringida',
    },
  },
};

// Función no utilizada - comentada para evitar warnings
// function createCompleteTranslation(base: Translations, partial: Partial<Translations>): Translations {
//   return {
//     app: { ...base.app, ...partial.app },
//     nav: { ...base.nav, ...partial.nav },
//     auth: { ...base.auth, ...partial.auth },
//     instances: { ...base.instances, ...partial.instances },
//     instanceList: { ...base.instanceList, ...partial.instanceList },
//     instanceView: { ...base.instanceView, ...partial.instanceView },
//     modSearch: { ...base.modSearch, ...partial.modSearch },
//     modManagement: { ...base.modManagement, ...partial.modManagement },
//     downloadModal: { ...base.downloadModal, ...partial.downloadModal },
//     instanceCreator: { ...base.instanceCreator, ...partial.instanceCreator },
//     settings: { ...base.settings, ...partial.settings },
//     userManagement: { ...base.userManagement, ...partial.userManagement },
//     languageSelector: { ...base.languageSelector, ...partial.languageSelector },
//     updater: { ...base.updater, ...partial.updater },
//   };
// }

// Helper functions
export function getLanguageFromLocale(locale: string): Language {
  if (locale.startsWith('es')) return 'es';
  return 'en';
}

export function saveLanguage(language: Language): void {
  localStorage.setItem('ethernal.language', language);
}

export function getStoredLanguage(): Language {
  const stored = localStorage.getItem('ethernal.language') || localStorage.getItem('language');
  const validLanguages: Language[] = ['en', 'es'];

  if (validLanguages.includes(stored as Language)) {
    return stored as Language;
  }

  // Fallback a idioma del navegador si no hay nada guardado
  try {
    return getLanguageFromLocale(navigator.language);
  } catch (e) {
    return 'en';
  }
}
