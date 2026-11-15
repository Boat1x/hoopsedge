"""Reproducible, dependency-free Xcode project generation. No signing changes."""
from pathlib import Path
import hashlib

root = Path(__file__).resolve().parents[1]
objects = []
def ident(name): return hashlib.sha256(name.encode()).hexdigest()[:24].upper()
def obj(name, value):
    key = ident(name); objects.append(f'{key} = {{ {value} }};'); return key
def ids(values): return '(' + ','.join(values) + ')'
def config(name, settings):
    return obj(name, 'isa = XCBuildConfiguration; buildSettings = {' + ';'.join(f'{k} = "{v}"' for k,v in settings.items()) + ';}; name = ' + name.split('-')[-1] + ';')
def configlist(name, target=False, test=False):
    configs=[]
    for mode in ['Debug','Release']:
        values={'CLANG_ENABLE_MODULES':'YES','IPHONEOS_DEPLOYMENT_TARGET':'17.0','SDKROOT':'iphoneos','SWIFT_VERSION':'5.0','SWIFT_OPTIMIZATION_LEVEL':'-Onone' if mode=='Debug' else '-O','DEBUG_INFORMATION_FORMAT':'dwarf' if mode=='Debug' else 'dwarf-with-dsym','SWIFT_ACTIVE_COMPILATION_CONDITIONS':'DEBUG' if mode=='Debug' else ''}
        if target:
            values.update(PRODUCT_NAME='$(TARGET_NAME)',PRODUCT_BUNDLE_IDENTIFIER='com.slidepicks.ios.tests' if test else 'com.slidepicks.ios',TARGETED_DEVICE_FAMILY='1',CODE_SIGN_STYLE='Automatic',DEVELOPMENT_TEAM='',GENERATE_INFOPLIST_FILE='YES' if test else 'NO')
            if test: values.update(TEST_HOST='$(BUILT_PRODUCTS_DIR)/Slide.app/$(BUNDLE_EXECUTABLE_FOLDER_PATH)/Slide',BUNDLE_LOADER='$(TEST_HOST)')
            else: values.update(INFOPLIST_FILE='Slide/Info.plist',ENABLE_PREVIEWS='YES')
            if mode=='Debug': values['ENABLE_TESTABILITY']='YES'
        configs.append(config(name+'-'+mode,values))
    return obj(name+'-configs','isa = XCConfigurationList; buildConfigurations = '+ids(configs)+'; defaultConfigurationIsVisible = 0; defaultConfigurationName = Release;')

refs=[]
def phase(name, files, kind):
    builds=[]
    for file in files:
        typ='sourcecode.swift' if file.endswith('.swift') else 'image.png' if file.endswith('.png') else 'text.xml'
        ref=obj(file, f'isa = PBXFileReference; lastKnownFileType = {typ}; path = "{file}"; sourceTree = "<group>";');refs.append(ref)
        builds.append(obj(file+'-build',f'isa = PBXBuildFile; fileRef = {ref};'))
    return obj(name,f'isa = {kind}; buildActionMask = 2147483647; files = {ids(builds)}; runOnlyForDeploymentPostprocessing = 0;')
app_sources=phase('app-sources',[str(p.relative_to(root)) for p in sorted((root/'Slide').glob('*.swift'))],'PBXSourcesBuildPhase')
app_resources=phase('app-resources',['Slide/PrivacyInfo.xcprivacy','Slide/BrandIcon.png'],'PBXResourcesBuildPhase')
frameworks=phase('app-frameworks',[],'PBXFrameworksBuildPhase')
app_product=obj('app-product','isa = PBXFileReference; explicitFileType = wrapper.application; path = Slide.app; sourceTree = BUILT_PRODUCTS_DIR;')
app=obj('app',f'isa = PBXNativeTarget; buildConfigurationList = {configlist("app",True)}; buildPhases = {ids([app_sources,frameworks,app_resources])}; buildRules = (); dependencies = (); name = Slide; productName = Slide; productReference = {app_product}; productType = "com.apple.product-type.application";')
test_sources=phase('test-sources',['SlideTests/AppOriginTests.swift'],'PBXSourcesBuildPhase')
test_frameworks=phase('test-frameworks',[],'PBXFrameworksBuildPhase')
test_product=obj('test-product','isa = PBXFileReference; explicitFileType = wrapper.cfbundle; path = SlideTests.xctest; sourceTree = BUILT_PRODUCTS_DIR;')
proxy=obj('proxy',f'isa = PBXContainerItemProxy; containerPortal = {ident("project")}; proxyType = 1; remoteGlobalIDString = {app}; remoteInfo = Slide;')
dep=obj('dependency',f'isa = PBXTargetDependency; target = {app}; targetProxy = {proxy};')
tests=obj('tests',f'isa = PBXNativeTarget; buildConfigurationList = {configlist("tests",True,True)}; buildPhases = {ids([test_sources,test_frameworks])}; buildRules = (); dependencies = {ids([dep])}; name = SlideTests; productName = SlideTests; productReference = {test_product}; productType = "com.apple.product-type.bundle.unit-test";')
products=obj('products',f'isa = PBXGroup; children = {ids([app_product,test_product])}; name = Products; sourceTree = "<group>";')
main=obj('main',f'isa = PBXGroup; children = {ids(refs+[products])}; sourceTree = "<group>";')
project=obj('project',f'isa = PBXProject; attributes = {{ LastUpgradeCheck = 2600; }}; buildConfigurationList = {configlist("project")}; compatibilityVersion = "Xcode 14.0"; developmentRegion = en; knownRegions = (en,Base); mainGroup = {main}; productRefGroup = {products}; projectDirPath = ""; projectRoot = ""; targets = {ids([app,tests])};')
folder=root/'Slide.xcodeproj';folder.mkdir(exist_ok=True)
(folder/'project.pbxproj').write_text('// !$*UTF8*$!\n{ archiveVersion = 1; classes = {}; objectVersion = 56; objects = {\n'+'\n'.join(objects)+'\n}; rootObject = '+project+'; }\n')
scheme=f'''<?xml version="1.0" encoding="UTF-8"?>
<Scheme LastUpgradeVersion="2600" version="1.3">
<BuildAction parallelizeBuildables="YES" buildImplicitDependencies="YES"><BuildActionEntries><BuildActionEntry buildForTesting="YES" buildForRunning="YES" buildForProfiling="YES" buildForArchiving="YES" buildForAnalyzing="YES"><BuildableReference BuildableIdentifier="primary" BlueprintIdentifier="{app}" BuildableName="Slide.app" BlueprintName="Slide" ReferencedContainer="container:Slide.xcodeproj"/></BuildActionEntry></BuildActionEntries></BuildAction>
<TestAction buildConfiguration="Debug" selectedDebuggerIdentifier="Xcode.DebuggerFoundation.Debugger.LLDB" selectedLauncherIdentifier="Xcode.IDEFoundation.Launcher.LLDB" shouldUseLaunchSchemeArgsEnv="YES"><Testables><TestableReference skipped="NO"><BuildableReference BuildableIdentifier="primary" BlueprintIdentifier="{tests}" BuildableName="SlideTests.xctest" BlueprintName="SlideTests" ReferencedContainer="container:Slide.xcodeproj"/></TestableReference></Testables></TestAction>
<LaunchAction buildConfiguration="Debug" selectedDebuggerIdentifier="Xcode.DebuggerFoundation.Debugger.LLDB" selectedLauncherIdentifier="Xcode.IDEFoundation.Launcher.LLDB" launchStyle="0" useCustomWorkingDirectory="NO" ignoresPersistentStateOnLaunch="NO" debugDocumentVersioning="YES" debugServiceExtension="internal" allowLocationSimulation="YES"><BuildableProductRunnable runnableDebuggingMode="0"><BuildableReference BuildableIdentifier="primary" BlueprintIdentifier="{app}" BuildableName="Slide.app" BlueprintName="Slide" ReferencedContainer="container:Slide.xcodeproj"/></BuildableProductRunnable></LaunchAction>
<ProfileAction buildConfiguration="Release" shouldUseLaunchSchemeArgsEnv="YES" savedToolIdentifier="" useCustomWorkingDirectory="NO" debugDocumentVersioning="YES"><BuildableProductRunnable runnableDebuggingMode="0"><BuildableReference BuildableIdentifier="primary" BlueprintIdentifier="{app}" BuildableName="Slide.app" BlueprintName="Slide" ReferencedContainer="container:Slide.xcodeproj"/></BuildableProductRunnable></ProfileAction>
<AnalyzeAction buildConfiguration="Debug"/><ArchiveAction buildConfiguration="Release" revealArchiveInOrganizer="YES"/>
</Scheme>'''
p=folder/'xcshareddata/xcschemes/Slide.xcscheme';p.parent.mkdir(parents=True,exist_ok=True);p.write_text(scheme)
